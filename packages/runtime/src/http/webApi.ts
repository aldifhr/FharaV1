import { existsSync, mkdirSync, watch, type FSWatcher } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { IncomingMessage, ServerResponse } from "node:http";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../../..");
const webApiDir = path.join(repoRoot, "apps", "web", "app", "api");
/** The modules the routes import (`@/lib/…`), which a route's text can change without touching the route file. */
const webLibDir = path.join(repoRoot, "apps", "web", "lib");
const webTsconfig = path.join(repoRoot, "apps", "web", "tsconfig.json");
const bundleDir = path.join(here, "..", "..", "dist", "web-api");

const routeFiles = [
  "about",
  "llm-providers",
  "magic-prompt",
  "open-in",
  "project-diff",
  "project-files",
  "random-name",
  "repo-docs",
];

type Handler = (request: any) => Promise<Response> | Response;
const routes = new Map<string, Partial<Record<"GET" | "POST", Handler>>>();
/** Counts bundle imports so a reloaded route is a URL Node has not cached. */
let importVersion = 0;

/**
 * Bundle one route before importing it. The routes import `@/…`, the web app's
 * own alias (`apps/web/tsconfig.json`), which plain Node cannot resolve; esbuild
 * reads that tsconfig's `paths`, so the alias resolves at build time and the
 * bundle carries no `@/…` left. Bare packages stay external and resolve from
 * node_modules at the bundle's location. `dist/` is gitignored.
 */
async function bundleRoute(name: string, file: string): Promise<string> {
  mkdirSync(bundleDir, { recursive: true });
  const outfile = path.join(bundleDir, `${name}.mjs`);
  await build({
    entryPoints: [file],
    outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    packages: "external",
    logLevel: "silent",
    tsconfig: webTsconfig,
  });
  // `import()` caches by URL, so re-importing the same outfile would hand back
  // the module this process already ran. The counter makes every reload a URL
  // Node has not seen, which is what lets a watcher take effect.
  importVersion += 1;
  return `${pathToFileURL(outfile).href}?v=${importVersion}`;
}

/**
 * Load (or reload) one route: bundle its file, import the fresh bundle and
 * replace the handler it serves. A route's own file and everything it imports
 * under `apps/web/lib` count as its source, so a change to either reloads it.
 */
async function loadRoute(name: string): Promise<void> {
  const file = path.join(webApiDir, name, "route.ts");
  // A route can be removed while this list is still being updated.
  if (!existsSync(file)) return;
  const module = await import(await bundleRoute(name, file));
  registerRoute(name, module);
}

function registerRoute(name: string, module: any): void {
  routes.set(`/api/${name}`, {
    GET: typeof module.GET === "function" ? module.GET : undefined,
    POST: typeof module.POST === "function" ? module.POST : undefined,
  });
}

export async function loadWebApiRoutes(): Promise<void> {
  for (const name of routeFiles) {
    try {
      await loadRoute(name);
    } catch (error) {
      console.warn(`[local] could not load web API route /api/${name}:`, error);
    }
  }
}

/**
 * The routes a set of changed files affects: a route's own file reloads that
 * route, and a change under `apps/web/lib` reloads all of them, because any
 * route may import from there.
 */
export function routesForChange(
  changed: readonly string[],
  routeNames: readonly string[] = routeFiles,
  apiDir: string = webApiDir,
  libDir: string = webLibDir
): string[] {
  // The separator matters: without it `apps/web/lib-other` would count as shared.
  const shared = `${libDir}${path.sep}`;
  return routeNames.filter((name) => {
    if (changed.includes(path.join(apiDir, name, "route.ts"))) return true;
    return changed.some((file) => file.startsWith(shared));
  });
}

/**
 * Keep the web API routes current while the backend runs. A dev server that
 * loaded its routes once kept serving the bundle it started with: editing a
 * route's list (Docs, for one) answered from the old copy until the backend was
 * restarted by hand. Watching the route files and the modules they import makes
 * an edit take effect on the next request, and a bundle that fails to build
 * leaves the route serving its last good version.
 */
export function watchWebApiRoutes(onError: (message: string) => void = () => undefined): () => void {
  let timer: NodeJS.Timeout | null = null;
  const pending = new Set<string>();
  const watchers: FSWatcher[] = [];

  const schedule = (file: string) => {
    pending.add(file);
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      const changed = [...pending];
      pending.clear();
      void reload(changed);
    }, 150);
  };

  const reload = async (changed: string[]): Promise<void> => {
    for (const name of routesForChange(changed)) {
      try {
        await loadRoute(name);
      } catch (error) {
        onError(`reload /api/${name} failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  };

  const watchTree = (dir: string): void => {
    if (!existsSync(dir)) return;
    try {
      watchers.push(
        watch(dir, { recursive: true }, (_event, name) => {
          if (!name) return;
          const file = path.join(dir, String(name));
          if (!file.endsWith(".ts") && !file.endsWith(".tsx")) return;
          schedule(file);
        })
      );
    } catch {
      /* a platform without a recursive watch keeps the routes it has */
    }
  };
  watchTree(webApiDir);
  watchTree(webLibDir);

  return () => {
    if (timer) clearTimeout(timer);
    for (const watcher of watchers) watcher.close();
  };
}

export async function handleWebApiRoute(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL
): Promise<boolean> {
  const route = routes.get(url.pathname);
  if (!route) return false;
  const handler = route[request.method as "GET" | "POST"];
  if (!handler) {
    response.writeHead(405).end("method not allowed");
    return true;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of request as any) chunks.push(chunk as Buffer);
  const body = Buffer.concat(chunks);
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(request.headers)) {
    if (typeof value === "string") headers[key] = value;
    else if (Array.isArray(value)) headers[key] = value.join(", ");
  }
  const { NextRequest } = await import(
    pathToFileURL(path.join(repoRoot, "apps", "web", "lib", "serverCompat.ts")).href
  );
  const incoming = new NextRequest(url.toString(), {
    method: request.method,
    headers,
    body: body.length > 0 && request.method !== "GET" ? body : undefined,
  });
  try {
    const result = await handler(incoming);
    response.writeHead(result.status, Object.fromEntries(result.headers as any));
    response.end(Buffer.from(await result.arrayBuffer()));
  } catch (error) {
    response.writeHead(500, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
  }
  return true;
}

