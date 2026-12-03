#!/usr/bin/env node
/**
 * `npm run doctor` — checks a local Fhara setup and prints ✓ / ! / ✗ with a
 * fix hint per problem. Exits 1 when a REQUIRED check fails.
 *
 * Secrets are never printed: env checks report variable NAMES only, and the LLM
 * check reports the HTTP status only.
 *
 * Env is read from process.env, then the repo's .env files (process.env wins):
 *   .env                 the one env file (worker, backend, web)
 *   apps/web/.env.local  optional override
 *
 * Which vars are required, their aliases and defaults come from
 * @fhara/config's generated env-manifest.json (npm run env:example).
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { ENV_MANIFEST, envFlag, manifestVar, withAliases } from "./envManifest.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Required in the worker (schema `required`), e.g. CONVEX_URL, FHARA_SERVICE_TOKEN. */
export const REQUIRED_WORKER_VARS = [...(ENV_MANIFEST.required.worker ?? [])];
export { manifestVar, withAliases };

// ---------------------------------------------------------------- pure parts

/** Minimal dotenv parser: KEY=value, quotes, `export`, comments. */
export function parseDotenv(text) {
  const out = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    let value = match[2];
    const quote = value[0];
    if ((quote === '"' || quote === "'") && value.indexOf(quote, 1) > 0) {
      value = value.slice(1, value.indexOf(quote, 1));
    } else {
      value = value.replace(/\s+#.*$/, "").trim();
    }
    out[match[1]] = value;
  }
  return out;
}

/** Later sources lose to earlier ones; empty strings count as unset. */
export function mergeEnv(...sources) {
  const out = {};
  for (const source of sources.reverse()) {
    for (const [key, value] of Object.entries(source ?? {})) {
      if (value !== undefined && value !== "") out[key] = value;
    }
  }
  return out;
}

export function parseVersion(version) {
  const [major = 0, minor = 0, patch = 0] = String(version).replace(/^v/, "").split(".").map((n) => Number.parseInt(n, 10) || 0);
  return { major, minor, patch };
}

/** `engines.node` is >=26; the repo pins the recommended major in .nvmrc. */
export function checkNode(version, recommendedMajor) {
  const v = parseVersion(version);
  const ok = v.major >= 26;
  if (!ok) return { status: "fail", detail: `Node ${version}`, hint: `Install Node >= 26 (recommended ${recommendedMajor ?? "LTS"}: nvm use)` };
  if (recommendedMajor && v.major !== Number(recommendedMajor)) {
    return { status: "warn", detail: `Node ${version} (.nvmrc recommends ${recommendedMajor})`, hint: "nvm install && nvm use" };
  }
  return { status: "ok", detail: `Node ${version}` };
}

/** Names from `names` that are unset in env. */
export function missingVars(env, names) {
  return names.filter((name) => !env[name]);
}

const ICON = { ok: "✓", warn: "!", fail: "✗", skip: "-" };

export function formatResult(result) {
  const head = `${ICON[result.status]} ${result.name}${result.detail ? ` — ${result.detail}` : ""}`;
  return result.hint && result.status !== "ok" ? `${head}\n    → ${result.hint}` : head;
}

/** Exit code: 1 when any required check failed. Warnings never fail. */
export function exitCodeFor(results) {
  return results.some((r) => r.status === "fail" && r.required !== false) ? 1 : 0;
}

// ---------------------------------------------------------------- checks

function readEnvFile(relative) {
  const file = path.join(ROOT, relative);
  if (!fs.existsSync(file)) return null;
  return parseDotenv(fs.readFileSync(file, "utf-8"));
}

function onPath(command) {
  if (command.includes("/")) return fs.existsSync(command) ? command : null;
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    const candidate = path.join(dir, command);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {}
  }
  return null;
}

async function fetchWithTimeout(url, init = {}, ms = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function run() {
  const files = {
    ".env": readEnvFile(".env"),
    ".env.local": readEnvFile(".env.local"),
    "apps/web/.env.local": readEnvFile("apps/web/.env.local"),
  };
  // `.env.local` is where `npx convex dev` writes the deployment URL, so it wins
  // over `.env`; process.env still wins over both.
  const env = mergeEnv(process.env, files[".env.local"], files[".env"], files["apps/web/.env.local"]);
  const results = [];
  const add = (r) => {
    results.push(r);
    console.log(formatResult(r));
  };

  console.log("Fhara doctor\n");

  // Node
  const nvmrc = fs.existsSync(path.join(ROOT, ".nvmrc")) ? fs.readFileSync(path.join(ROOT, ".nvmrc"), "utf-8").trim() : undefined;
  add({ name: "Node.js", ...checkNode(process.version, nvmrc) });

  // dependencies: this is a pnpm workspace, which installs into node_modules/.pnpm
  // and writes node_modules/.modules.yaml.
  const depsInstalled = fs.existsSync(path.join(ROOT, "node_modules", ".modules.yaml"));
  add(
    depsInstalled
      ? { name: "Dependencies", status: "ok", detail: "node_modules present" }
      : { name: "Dependencies", status: "fail", detail: "node_modules missing", hint: "pnpm install" },
  );

  // .env files
  add(
    files[".env"]
      ? { name: ".env", status: "ok", detail: "present" }
      : { name: ".env", status: "fail", detail: "missing", hint: "cp .env.example .env and fill it in" },
  );
  // vite.config.mts loads the root .env; apps/web/.env.local is only an
  // override (it wins over .env).
  const webEnv = mergeEnv(process.env, files["apps/web/.env.local"], files[".env"]);
  add(
    webEnv.FHARA_SERVICE_TOKEN
      ? { name: "Web server token", status: "ok", detail: "FHARA_SERVICE_TOKEN set for the web server" }
      : {
          name: "Web server token",
          status: "warn",
          required: false,
          detail: "FHARA_SERVICE_TOKEN not set for the web server — Settings LLM/MCP writes and enhance are disabled",
          hint: "set FHARA_SERVICE_TOKEN in .env",
        },
  );
  // Convex runs a local deployment: `npx convex dev` keeps the backend state in
  // `.convex/` and needs no account, no deploy key and no CONVEX_DEPLOYMENT.
  const localDeployment = fs.existsSync(path.join(ROOT, ".convex"));
  add(
    localDeployment
      ? { name: "Convex local deployment", status: "ok", detail: ".convex present" }
      : {
          name: "Convex local deployment",
          status: "warn",
          required: false,
          detail: "no local deployment yet",
          hint: "npx convex dev (creates it and generates apps/api/functions/_generated)",
        },
  );

  // required worker vars
  const runtimeUrl = withAliases(env, "CONVEX_URL");
  const resolved = Object.fromEntries(REQUIRED_WORKER_VARS.map((name) => [name, withAliases(env, name)]));
  const missingRequired = missingVars(resolved, REQUIRED_WORKER_VARS);
  add(
    missingRequired.length === 0
      ? { name: "Required env", status: "ok", detail: `${REQUIRED_WORKER_VARS.join(", ")} set` }
      : { name: "Required env", status: "fail", detail: `missing: ${missingRequired.join(", ")}`, hint: "set them in .env (see .env.example)" },
  );
  const optionalSet = ["PROVIDER_ENCRYPTION_KEY", "WORKSPACE_ROOT"].filter((n) => env[n]);
  add({ name: "Optional env", status: "ok", detail: optionalSet.length ? `set: ${optionalSet.join(", ")}` : "none of PROVIDER_ENCRYPTION_KEY, WORKSPACE_ROOT set" });

  // LLM endpoint: Settings is the only source (plan 072). Test a connection there.
  add({
    name: "LLM endpoint",
    status: "warn",
    required: false,
    detail: "not checked from the environment — use Test in Settings → LLM & Models",
    hint: "add a connection with a stored key, then press Test",
  });

  // Convex backend: the same public `/api/query` a client uses. A 404 or an
  // error body means the local deployment answered but has no functions pushed,
  // so it is reported as a failure, never as "reachable, deployed".
  let runtimeReachable = false;
  if (!runtimeUrl) {
    add({
      name: "Convex backend",
      status: "fail",
      detail: "no URL",
      hint: "set CONVEX_URL to the local deployment's URL (npx convex dev prints it)",
    });
  } else {
    try {
      const res = await fetchWithTimeout(`${runtimeUrl.replace(/\/+$/, "")}/api/query`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: "agents:list", args: {}, format: "json" }),
      });
      const body = await res.json().catch(() => ({}));
      runtimeReachable = res.ok && body.status === "success";
      if (runtimeReachable) {
        add({
          name: "Convex backend",
          status: "ok",
          detail: `reachable, functions deployed (${Array.isArray(body.value) ? body.value.length : "?"} agents)`,
        });
      } else {
        add({
          name: "Convex backend",
          status: "fail",
          detail: `reachable, functions not answering (${res.status}${body.errorMessage ? `: ${body.errorMessage}` : ""})`,
          hint: "npx convex dev (pushes the functions to the local deployment)",
        });
      }
    } catch (err) {
      add({
        name: "Convex backend",
        status: "fail",
        detail: `unreachable (${err.name === "AbortError" ? "timeout" : err.cause?.code ?? err.message})`,
        hint: "npx convex dev",
      });
    }
  }

  // The local deployment takes the root `.env` (`npx convex dev` pushes it), so
  // the worker and the backend read one value; it is never printed here.
  add(
    env.FHARA_SERVICE_TOKEN
      ? { name: "Worker service token", status: "ok", detail: "set in .env (the local deployment takes the same value)" }
      : {
          name: "Worker service token",
          status: "fail",
          detail: "FHARA_SERVICE_TOKEN missing",
          hint: "generate one (openssl rand -hex 32) and put it in .env",
        },
  );

  // GitHub access (plan 079): the Git CLI's credential helper, not an OAuth app.
  // `git credential fill` is checked live because there is no env var to inspect.
  try {
    const out = execFileSync("git", ["credential", "fill"], {
      input: "protocol=https\nhost=github.com\n\n",
      encoding: "utf8",
      timeout: 10_000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      stdio: ["pipe", "pipe", "ignore"],
    });
    const hasToken = /^password=.+/m.test(out);
    add(
      hasToken
        ? { name: "GitHub credential (Git)", status: "ok", detail: "a credential helper for github.com is configured" }
        : {
            name: "GitHub credential (Git)",
            status: "warn",
            required: false,
            detail: "no credential helper entry for github.com",
            hint: "set up a Git credential helper: https://git-scm.com/docs/gitcredentials",
          },
    );
  } catch {
    add({
      name: "GitHub credential (Git)",
      status: "warn",
      required: false,
      detail: "could not query the Git credential helper",
      hint: "set up a Git credential helper: https://git-scm.com/docs/gitcredentials",
    });
  }

  // Chromium for browser QA
  const qaRequired = envFlag(env, "ORCHESTRATOR_QA_REQUIRED", envFlag(env, "QA_REQUIRED", false));
  const explicitChromium = env.QA_CHROMIUM_PATH ?? env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  let chromium = null;
  let chromiumFrom = "";
  if (explicitChromium) {
    if (fs.existsSync(explicitChromium)) {
      chromium = explicitChromium;
      chromiumFrom = env.QA_CHROMIUM_PATH ? "QA_CHROMIUM_PATH" : "PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH";
    }
  } else {
    try {
      const require = createRequire(path.join(ROOT, "packages/worker/package.json"));
      const executable = require("playwright").chromium.executablePath();
      if (executable && fs.existsSync(executable)) {
        chromium = executable;
        chromiumFrom = "Playwright";
      }
    } catch {}
  }
  add(
    chromium
      ? { name: "Chromium (browser QA)", status: "ok", detail: `found via ${chromiumFrom}` }
      : {
          name: "Chromium (browser QA)",
          status: qaRequired ? "fail" : "warn",
          required: qaRequired,
          detail: explicitChromium ? "configured path does not exist" : "not installed — UI QA will be reported as environment-blocked",
          hint: "cd packages/worker && npx playwright install chromium, or set QA_CHROMIUM_PATH",
        },
  );

  // OpenCode
  const runtime = (env.ORCHESTRATOR_EXECUTION_RUNTIME ?? env.ORCHESTRATOR_RUNTIME ?? "api").toLowerCase();
  const openCodeNeeded = runtime === "opencode" || runtime === "native-provider";
  const openCodeCommand = env.ORCHESTRATOR_NATIVE_PROVIDER_COMMAND ?? "opencode";
  const openCodePath = onPath(openCodeCommand);
  add(
    openCodePath
      ? { name: "OpenCode CLI", status: "ok", detail: `${openCodeCommand} found` }
      : {
          name: "OpenCode CLI",
          status: openCodeNeeded ? "fail" : "warn",
          required: openCodeNeeded,
          detail: `${openCodeCommand} not on PATH${openCodeNeeded ? " but ORCHESTRATOR_EXECUTION_RUNTIME=opencode" : " (optional; only for the OpenCode runtime)"}`,
          hint: "npm i -g opencode-ai, or set ORCHESTRATOR_NATIVE_PROVIDER_COMMAND",
        },
  );

  // git identity (task commits)
  const gitValue = (key) => {
    try {
      return execFileSync("git", ["config", key], { cwd: ROOT, encoding: "utf-8" }).trim();
    } catch {
      return "";
    }
  };
  const gitMissing = ["user.name", "user.email"].filter((k) => !gitValue(k));
  add(
    gitMissing.length === 0
      ? { name: "Git identity", status: "ok", detail: "user.name and user.email set" }
      : { name: "Git identity", status: "fail", detail: `missing ${gitMissing.join(", ")}`, hint: 'git config --global user.name "…" && git config --global user.email "…"' },
  );

  const code = exitCodeFor(results);
  const failed = results.filter((r) => r.status === "fail" && r.required !== false).length;
  const warned = results.filter((r) => r.status === "warn" || (r.status === "fail" && r.required === false)).length;
  console.log(`\n${code === 0 ? "Ready" : "Not ready"}: ${failed} required failure(s), ${warned} warning(s).`);
  return code;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  run().then((code) => process.exit(code));
}
