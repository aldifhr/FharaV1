#!/usr/bin/env node
/**
 * Local backend dev runner: rebuilds the function bundle and restarts the
 * server whenever backend source changes.
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { context } from "esbuild";
import { nextBackoff } from "../../../scripts/supervise.mjs";
import { buildOptions, functionsDir, listModules, outFile, writeTypesFile } from "./build-functions.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const runtimeDir = path.resolve(here, "..");
const srcDir = path.join(runtimeDir, "src");
const schemaFile = path.join(functionsDir, "schema.ts");
const generator = path.join(here, "generate-datamodel.mts");
const isWin = process.platform === "win32";
const ignoredNames = new Set(["generatedDataModel.ts"]);

export function isWatchedTsFile(name) {
  return name.endsWith(".ts") && !name.endsWith(".test.ts") && !ignoredNames.has(name);
}

const watchers = new Map();
const pending = new Set();
let debounce = null;
let ctx = null;
let child = null;
let stopping = false;
let startedAt = 0;
let backoff = 0;
let restartTimer = null;
let restartChain = Promise.resolve();

function runGenerator() {
  const result = spawnSync(process.execPath, ["--import", "tsx", generator], {
    cwd: runtimeDir,
    stdio: "inherit",
    windowsHide: true,
  });
  if (result.status !== 0) throw new Error("datamodel generation failed");
}

function watchTree(dir, onEvent) {
  if (!fs.existsSync(dir) || watchers.has(dir)) return;
  const watcher = fs.watch(dir, (event, name) => {
    if (!name) return;
    const full = path.join(dir, name);
    try {
      if (fs.statSync(full).isDirectory()) watchTree(full, onEvent);
    } catch {
      /* deleted between event and stat */
    }
    if (isWatchedTsFile(name)) onEvent(full);
  });
  watcher.on("error", (error) => console.error(`[dev] watch error in ${dir}:`, error.message));
  watchers.set(dir, watcher);
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) watchTree(path.join(dir, entry.name), onEvent);
  }
}

function schedule(fullPath) {
  pending.add(fullPath);
  if (debounce) clearTimeout(debounce);
  debounce = setTimeout(() => {
    const changes = [...pending];
    pending.clear();
    debounce = null;
    void applyChanges(changes);
  }, 150);
}

function stopServer() {
  const target = child;
  child = null;
  if (!target || target.exitCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve();
    };
    target.once("exit", finish);
    const timer = setTimeout(() => {
      if (isWin) {
        spawnSync("taskkill", ["/pid", String(target.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
      } else {
        try {
          process.kill(-target.pid, "SIGKILL");
        } catch {
          target.kill("SIGKILL");
        }
      }
      finish();
    }, 3000);
    timer.unref();
    if (isWin) {
      spawnSync("taskkill", ["/pid", String(target.pid), "/T"], { windowsHide: true, stdio: "ignore" });
    } else {
      try {
        process.kill(-target.pid, "SIGTERM");
      } catch {
        target.kill("SIGTERM");
      }
    }
  });
}

function startServer() {
  const spawned = spawn(process.execPath, ["--import", "tsx", path.join(srcDir, "server.ts")], {
    cwd: runtimeDir,
    stdio: "inherit",
    detached: !isWin,
    windowsHide: true,
    env: process.env,
  });
  child = spawned;
  spawned.on("exit", (code, signal) => {
    if (child !== spawned || stopping) return;
    child = null;
    const uptime = Date.now() - startedAt;
    backoff = nextBackoff(backoff, uptime);
    console.log(`[dev] backend exited (${signal ?? code}); restarting in ${backoff / 1000}s`);
    restartTimer = setTimeout(startServer, backoff);
  });
}

async function restart() {
  if (restartTimer) {
    clearTimeout(restartTimer);
    restartTimer = null;
  }
  await stopServer();
  if (!stopping) startServer();
}

function queueRestart() {
  restartChain = restartChain.then(restart, (error) => {
    console.error("[dev] previous restart failed:", error);
    return restart();
  });
  return restartChain;
}

async function applyChanges(changes) {
  try {
    if (changes.some((file) => file === schemaFile)) runGenerator();
    await ctx.dispose();
    ctx = await context(buildOptions());
    await ctx.rebuild();
    writeTypesFile();
    console.log("[dev] backend sources changed; restarting server");
    await queueRestart();
  } catch (error) {
    console.error("[dev] rebuild failed:", error);
  }
}

async function shutdown() {
  if (stopping) return;
  stopping = true;
  if (debounce) clearTimeout(debounce);
  if (restartTimer) clearTimeout(restartTimer);
  for (const watcher of watchers.values()) watcher.close();
  await stopServer();
  await ctx?.dispose();
  process.exit(0);
}

async function main() {
  runGenerator();
  const count = listModules().length;
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  ctx = await context(buildOptions());
  await ctx.rebuild();
  writeTypesFile();
  console.log(`[dev] bundled ${count} function modules; watching backend sources`);
  watchTree(functionsDir, schedule);
  watchTree(srcDir, schedule);
  startServer();
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  void main().catch((error) => {
    console.error("[dev] startup failed:", error);
    process.exit(1);
  });
}
