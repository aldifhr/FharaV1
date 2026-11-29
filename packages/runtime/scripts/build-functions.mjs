import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const runtimeDir = path.join(root, "apps", "api", "functions");
const runtimeServer = path.join(here, "..", "src", "runtime", "server.ts");

export const functionsDir = runtimeDir;
export const outFile = path.join(here, "..", "dist", "functions.mjs");
export const typesFile = path.join(path.dirname(outFile), "functions.d.mts");

const skip = new Set(["schema.ts", "crons.ts", "http.ts", "runtime.config.ts", "cardTypes.ts"]);

export function listModules() {
  return fs
    .readdirSync(functionsDir)
    .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts") && !skip.has(name))
    .map((name) => name.slice(0, -3))
    .sort();
}

export function entrySource() {
  const modules = listModules();
  const lines = modules.map((name, index) => `import * as m${index} from "./${name}";`);
  lines.push(`export const modules = { ${modules.map((name, index) => `${JSON.stringify(name)}: m${index}`).join(", ")} };`);
  return { contents: lines.join("\n"), resolveDir: functionsDir, sourcefile: "__local_entry.ts", loader: "ts" };
}

export function writeTypesFile() {
  fs.writeFileSync(typesFile, "export declare const modules: Record<string, unknown>;\n", "utf8");
}

export function buildOptions() {
  return {
    stdin: entrySource(),
    outfile: outFile,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    packages: "external",
    sourcemap: true,
    logLevel: "info",
    plugins: [
      {
        name: "local-runtime-server",
        setup(pluginBuild) {
          pluginBuild.onResolve({ filter: /(^|\/)_generated\/server$/ }, () => ({
            path: runtimeServer,
          }));
          pluginBuild.onResolve({ filter: /^@\/api\// }, (args) => ({
            path: path.join(root, "apps", "api", args.path.slice(3)),
          }));
          pluginBuild.onResolve({ filter: /^@\// }, (args) => ({
            path: path.join(runtimeDir, args.path.slice(2)),
          }));
        },
      },
    ],
  };
}

async function main() {
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  await build(buildOptions());
  writeTypesFile();
  console.log(`[local] bundled ${listModules().length} function modules`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await main();
