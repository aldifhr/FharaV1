import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv, type Plugin, type ViteDevServer } from "vite";
import react from "@vitejs/plugin-react";
import { apiRouteName } from "./lib/apiRoutePath.ts";
import { NextRequest } from "./lib/serverCompat.ts";

const root = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(root, "../..");

const alias = [
  { find: "@/api", replacement: path.resolve(root, "../api") },
  { find: "@", replacement: root },
];

/**
 * The local web server reads the same root `.env` as the worker: Vite only
 * loads `apps/web`'s env files, so server-side handlers would otherwise see
 * no `FHARA_SERVICE_TOKEN`. `process.env` wins, then `apps/web/.env.local`,
 * then the repository `.env`.
 */
function loadServerEnv(mode: string) {
  for (const source of [loadEnv(mode, root, ""), loadEnv(mode, repoRoot, "")]) {
    for (const [key, value] of Object.entries(source)) {
      if (process.env[key] === undefined) process.env[key] = value;
    }
  }
}

type Middlewares = { use(handler: (req: NodeIncoming, res: NodeResponse, next: (error?: unknown) => void) => void): void };
type NodeIncoming = import("node:http").IncomingMessage;
type NodeResponse = import("node:http").ServerResponse;
type LoadModule = (file: string) => Promise<Record<string, unknown>>;

/** Every `app/api/<name>/route.ts` is served here; the filesystem is the list. */
function apiRoutes(): Plugin {
  const apiDir = path.join(root, "app/api");
  const files = new Map<string, string>();
  for (const entry of fs.readdirSync(apiDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const file = path.join(apiDir, entry.name, "route.ts");
    if (fs.existsSync(file)) files.set(entry.name, file);
  }

  const attach = (middlewares: Middlewares, load: () => LoadModule) => {
    middlewares.use(async (req, res, next) => {
      const name = apiRouteName(req.url ?? "");
      const file = name ? files.get(name) : undefined;
      if (!file) return next();
      try {
        const handlers = await load()(file);
        const method = (req.method ?? "GET").toUpperCase();
        const handler = handlers[method];
        if (typeof handler !== "function") {
          res.statusCode = 405;
          res.setHeader("content-type", "application/json; charset=utf-8");
          res.end(JSON.stringify({ error: "Method not allowed" }));
          return;
        }
        const headers = new Headers();
        for (const [key, value] of Object.entries(req.headers)) {
          if (value === undefined) continue;
          headers.set(key, Array.isArray(value) ? value.join(", ") : String(value));
        }
        const host = headers.get("host") ?? "127.0.0.1:3000";
        const body = await readBody(req);
        const request = new NextRequest(`http://${host}${req.url ?? "/"}`, {
          method,
          headers,
          ...(body ? { body } : {}),
        });
        const response: Response = await handler(request);
        res.statusCode = response.status;
        response.headers.forEach((value, key) => res.setHeader(key, value));
        res.end(Buffer.from(await response.arrayBuffer()));
      } catch (error) {
        next(error);
      }
    });
  };

  return {
    name: "fhara-api-routes",
    configureServer(server) {
      attach(server.middlewares as Middlewares, () => (file) => server.ssrLoadModule(file));
    },
    configurePreviewServer(server) {
      let preview: ViteDevServer | null = null;
      const load: LoadModule = async (file) => {
        preview ??= await createPreviewLoader();
        return preview.ssrLoadModule(file);
      };
      attach(server.middlewares as Middlewares, () => load);
    },
  };
}

async function createPreviewLoader(): Promise<ViteDevServer> {
  const { createServer } = await import("vite");
  return createServer({
    configFile: false,
    root,
    appType: "custom",
    logLevel: "silent",
    plugins: [react()],
    resolve: { alias, dedupe: ["react", "react-dom", "react/jsx-runtime"] },
    server: { middlewareMode: true },
  });
}

async function readBody(req: NodeIncoming): Promise<Buffer | null> {
  if (req.method === "GET" || req.method === "HEAD") return null;
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return chunks.length ? Buffer.concat(chunks) : null;
}

export default defineConfig(({ mode }) => {
  loadServerEnv(mode);
  return {
    plugins: [react(), apiRoutes()],
    define: {
      // The browser's Convex client reads this global (lib/env.client.ts).
      __CONVEX_URL__: JSON.stringify(process.env.CONVEX_URL ?? ""),
    },
    resolve: {
      dedupe: ["react", "react-dom", "react/jsx-runtime"],
      alias,
    },
    server: {
      host: "127.0.0.1",
      port: 3000,
      strictPort: false,
      proxy: {
        // Convex HTTP actions (GitHub webhooks, scheduled hooks) answer on the
        // deployment's site port; only paths this plugin did not claim reach it.
        "/api": { target: process.env.CONVEX_SITE_URL ?? "http://127.0.0.1:3211" },
      },
    },
    preview: {
      host: "127.0.0.1",
      port: 3000,
      proxy: {
        "/api": { target: process.env.CONVEX_SITE_URL ?? "http://127.0.0.1:3211" },
      },
    },
    build: {
      outDir: "dist",
      emptyOutDir: true,
    },
  };
});
