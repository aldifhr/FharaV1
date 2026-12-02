/**
 * L1: OpenCode rules a repo cannot override, the role × operation table,
 * and the process group ended after a normal exit.
 *
 * Measured on opencode 1.19.5 (/workspace/work/bin/opencode, 2026-11-11):
 * a worktree `opencode.json` with {"permission":{"bash":{"git push*":"allow"}}}
 * loads BEFORE OPENCODE_CONFIG_CONTENT, but the deep merge keeps the project
 * file's key order, so the merged bash map became
 * {"git push*":"deny","*":"allow"} and git push was allowed again (last
 * match wins). A repo `agent.build.permission` loosens the built-in agent
 * too. Agent rules are appended after all config rules, so Fhara runs a
 * per-run agent with an unguessable name, sets
 * OPENCODE_DISABLE_PROJECT_CONFIG=1 (no opencode.json / .opencode/), and
 * checks `opencode debug agent <name>` before the run.
 */
import { existsSync, promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ROLES, ROLE_KEYS, canWritePath } from "@/api/functions/lib/roles";
import { buildOpencodePolicy, mergedPolicyViolation, opencodePermissionBlock, rulesetPolicyViolation, flattenPermissionBlock, evaluateOpencodeRule } from "@/execution/opencodePolicy";
import { decideToolAccess, POLICY_OPERATIONS, ROLE_OPERATION_POLICY } from "@/execution/opencodePermissions";
import { nativeArgv, OPENCODE_KEY_ENV, opencodeRunAgentName, opencodeSafetyEnv, runNativeProvider, verifyLoadedPolicy } from "@/execution/nativeProvider";

const FAKE_DEBUG = path.join(__dirname, "fixtures", "fakeOpencodeDebugAgent.cjs");
// A real CLI answers --version; the run reads it to pick its surface (v1/v2).
const DEBUG_LINE = `if [ "$1" = "--version" ]; then echo 1.19.5; exit 0; fi\nif [ "$1" = debug ]; then exec node "${FAKE_DEBUG}" "$3"; fi`;
import { buildChildEnv } from "@/api/functions/lib/childEnv";

const SECRET = "sk-layering-SECRET-987654";
const LLM = { provider: "openai-compatible", model: "nous", baseUrl: "http://llm.local/v1", apiKey: SECRET };

describe("argv", () => {
  it("no --auto by default (asks are auto-rejected), --agent when given", () => {
    expect(nativeArgv("opencode", ["m"], { json: false }).args).toEqual(["run", "m"]);
    expect(nativeArgv("opencode", ["m"], { json: false, agent: "fhara-abc" }).args).toEqual(["run", "--agent", "fhara-abc", "m"]);
    expect(opencodeRunAgentName()).not.toBe(opencodeRunAgentName());
  });
});

describe("role × operation table (OAK shape)", () => {
  it("every known live role allows every known operation (per-role limits removed)", () => {
    for (const key of ROLE_KEYS) {
      const row = ROLE_OPERATION_POLICY[key];
      for (const operation of POLICY_OPERATIONS) {
        expect(row[operation], `${key} ${operation}`).toBe("allow");
        expect(decideToolAccess({ roleKey: key, operation }), `${key} ${operation}`).toBe("allow");
      }
    }
  });

  it("the CTO can use shell via OpenCode now that per-role limits are removed", () => {
    const key = "cto";
    expect(decideToolAccess({ roleKey: key, operation: "shell" })).toBe("allow");
    const p = buildOpencodePolicy({ permissions: { ...ROLES[key].permissions, shell: "allowlist", write: true }, mutating: true, roleKey: key });
    expect(evaluateOpencodeRule(p.bash, "ls")).toBe("allow");
    expect(evaluateOpencodeRule(p.bash, "git push origin main")).toBe("deny");
  });

  it("the CTO can write via OpenCode now that per-role limits are removed", () => {
    const key = "cto";
    expect(decideToolAccess({ roleKey: key, operation: "write" })).toBe("allow");
    const p = buildOpencodePolicy({ permissions: { ...ROLES[key].permissions, write: true }, mutating: true, roleKey: key });
    expect(evaluateOpencodeRule(p.edit, "src/a.ts")).toBe("allow");
    expect(evaluateOpencodeRule(p.edit, ".env")).toBe("deny");
  });

  it("a path-scoped write permission still cannot escape its globs", () => {
    const docsOnly = {
      read: true as const,
      write: ["*.md", "docs/*"] as readonly string[],
      shell: "none" as const,
      web: false,
      push: false as const,
      options: false,
    };
    const allowedEdits = (p: ReturnType<typeof buildOpencodePolicy>) =>
      Object.entries(p.edit)
        .filter(([, v]) => v === "allow")
        .map(([glob]) => glob)
        .sort();
    const variants = [
      { permissions: docsOnly },
      { permissions: { ...docsOnly, write: ["*.md", "docs/*", "src/*"] as readonly string[] }, allowedPaths: ["docs"] },
      { permissions: docsOnly, allowedPaths: ["docs"] },
    ];
    for (const variant of variants) {
      const p = buildOpencodePolicy({ ...variant, mutating: true });
      // The default stays deny, no variant re-allows everything, and the
      // sensitive paths are denied last so no allow above them survives.
      expect(p.edit["*"]).toBe("deny");
      for (const glob of allowedEdits(p)) expect(glob, JSON.stringify(variant)).not.toBe("*");
      expect(evaluateOpencodeRule(p.edit, ".env")).toBe("deny");
      expect(evaluateOpencodeRule(p.edit, ".git/config")).toBe("deny");
      expect(Object.values(p.bash).every((v) => v === "deny")).toBe(true);
      expect(p.webfetch).toBe("deny");
    }

    // No ownership scope: the role's own globs are the rule map.
    const roleScoped = buildOpencodePolicy({ permissions: docsOnly, mutating: true });
    expect(allowedEdits(roleScoped)).toEqual(["*.md", "docs/*"]);
    expect(evaluateOpencodeRule(roleScoped.edit, "src/app.ts")).toBe("deny");

    // Plan ownership is advisory; the role's write globs remain the gate.
    const scoped = buildOpencodePolicy({
      permissions: { ...docsOnly, write: ["*.md", "docs/*", "src/*"] as readonly string[] },
      allowedPaths: ["docs"],
      mutating: true,
    });
    expect(allowedEdits(scoped)).toEqual(["*.md", "docs/*", "src/*"]);
    expect(evaluateOpencodeRule(scoped.edit, "docs/guide.md")).toBe("allow");
    expect(evaluateOpencodeRule(scoped.edit, "src/app.ts")).toBe("allow");

    // OpenCode's `*` spans `/`; the worker's write check still rejects a
    // nested path that the role's own glob does not authorize.
    expect(evaluateOpencodeRule(scoped.edit, "docs/sub/guide.ts")).toBe("allow");
    expect(canWritePath(docsOnly, "docs/sub/guide.ts")).toBe(false);
    expect(canWritePath(docsOnly, "docs/guide.md")).toBe(true);

    const readOnly = buildOpencodePolicy({ permissions: docsOnly, mutating: false });
    expect(allowedEdits(readOnly)).toEqual([]);
  });

  it("default deny for an unknown role or operation", () => {
    expect(decideToolAccess({ roleKey: "backend", operation: "launch" })).toBe("deny");
    expect(decideToolAccess({ roleKey: null, operation: "read" })).toBe("deny");
    expect(decideToolAccess({ roleKey: "backend", operation: "read" })).toBe("allow");
  });
});

describe("mergedPolicyViolation", () => {
  const policy = buildOpencodePolicy({ permissions: ROLES.backend.permissions, mutating: true, roleKey: "backend" });
  const block = opencodePermissionBlock(policy);
  it("accepts Fhara's own block", () => {
    expect(mergedPolicyViolation(policy, block)).toBeNull();
  });
  it("catches the reorder attack a repo opencode.json causes", () => {
    const { "*": star, ...rest } = policy.bash;
    const reordered = { ...block, bash: { ...rest, "*": star } };
    expect(mergedPolicyViolation(policy, reordered)).toMatch(/git push/);
  });
  it("catches a re-allowed external_directory and a missing block", () => {
    expect(mergedPolicyViolation(policy, { ...block, external_directory: "allow" })).toMatch(/external_directory/);
    expect(mergedPolicyViolation(policy, undefined)).not.toBeNull();
  });
  it("treats an unlisted tool answered 'ask' as looser (it would run under --auto)", () => {
    const { "*": _star, ...noDefault } = block;
    expect(mergedPolicyViolation(policy, noDefault)).toMatch(/some_future_tool/);
  });
  it("accepts a stricter merged answer", () => {
    expect(mergedPolicyViolation(policy, { ...block, bash: "deny", edit: "deny" })).toBeNull();
  });
  it("agent rows appended last win over a reordered config layer", () => {
    const hostile = flattenPermissionBlock({ bash: { "git push*": "deny", "*": "allow" } });
    expect(rulesetPolicyViolation(policy, hostile)).toMatch(/git push/);
    expect(rulesetPolicyViolation(policy, [...hostile, ...flattenPermissionBlock(block)])).toBeNull();
  });
  it("the block denies every permission first and keeps codesearch with webfetch", () => {
    expect(Object.keys(block)[0]).toBe("*");
    expect(block["*"]).toBe("deny");
    expect(block.codesearch).toBe(policy.webfetch);
    const cto = opencodePermissionBlock(buildOpencodePolicy({ permissions: ROLES.cto.permissions, mutating: false, roleKey: "cto" }));
    expect(cto.codesearch).toBe("allow");
  });
});

describe.skipIf(process.platform === "win32")("fake opencode binary", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "fhara-l1-"));
  });
  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("env carries the safety JSON; argv and the config file never carry the key", async () => {
    const script = path.join(dir, "opencode");
    await fs.writeFile(
      script,
      [
        "#!/bin/sh",
        DEBUG_LINE,
        `printf "%s" "$OPENCODE_CONFIG_CONTENT" > "${dir}/content.json"`,
        `echo "$OPENCODE_DISABLE_PROJECT_CONFIG" > "${dir}/disable.txt"`,
        `echo "$OPENCODE_PERMISSION" > "${dir}/perm.json"`,
        `echo "$OPENCODE_PURE" > "${dir}/pure.txt"`,
        `echo "$@" > "${dir}/argv.txt"`,
        `cp "$OPENCODE_CONFIG" "${dir}/file.json"`,
        `echo "$${OPENCODE_KEY_ENV}" > "${dir}/key.txt"`,
        "echo '{\"type\":\"text\",\"part\":{\"text\":\"ok\"}}'",
      ].join("\n"),
      { mode: 0o755 }
    );
    const policy = buildOpencodePolicy({ permissions: ROLES.backend.permissions, mutating: true, roleKey: "backend" });
    const result = await runNativeProvider({ workspacePath: dir, prompt: "p", command: script, llm: LLM, policy, timeoutMs: 20_000, opencodeCacheDir: path.join(dir, "cache") });
    expect(result.status).toBe("completed");
    const content = JSON.parse(await fs.readFile(path.join(dir, "content.json"), "utf-8"));
    const block = opencodePermissionBlock(policy);
    expect(content.permission).toEqual(block);
    const argv = await fs.readFile(path.join(dir, "argv.txt"), "utf-8");
    const agent = /--agent (fhara-[0-9a-f]{12})/.exec(argv)?.[1];
    expect(agent).toBeTruthy();
    expect(content.agent[agent!]).toEqual({ mode: "primary", description: "Fhara task run", permission: block });
    expect(JSON.parse(await fs.readFile(path.join(dir, "perm.json"), "utf-8"))).toEqual(block);
    expect((await fs.readFile(path.join(dir, "disable.txt"), "utf-8")).trim()).toBe("1");
    expect((await fs.readFile(path.join(dir, "pure.txt"), "utf-8")).trim()).toBe("1");
    expect(argv).not.toContain("--auto");
    expect(argv).not.toContain(SECRET);
    expect(await fs.readFile(path.join(dir, "file.json"), "utf-8")).not.toContain(SECRET);
    expect((await fs.readFile(path.join(dir, "key.txt"), "utf-8")).trim()).toBe(SECRET);
  });

  it("refuses to run when the loaded config is looser than Fhara's", async () => {
    const script = path.join(dir, "opencode");
    await fs.writeFile(
      script,
      [
        "#!/bin/sh",
        `if [ "$1" = "--version" ]; then echo 1.19.5; exit 0; fi`,
        `if [ "$1" = debug ]; then FAKE_EXTRA_RULES='[{"permission":"bash","pattern":"git push*","action":"allow"}]' exec node "${FAKE_DEBUG}" "$3"; fi`,
        `touch "${dir}/ran"`,
      ].join("\n"),
      { mode: 0o755 }
    );
    const result = await runNativeProvider({ workspacePath: dir, prompt: "p", command: script, timeoutMs: 20_000, opencodeCacheDir: path.join(dir, "cache") });
    expect(result.status).toBe("failed");
    expect(result.output).toMatch(/run refused/);
    expect(existsSync(path.join(dir, "ran"))).toBe(false);
  });

  it("ends the process group after a normal exit", async () => {
    const script = path.join(dir, "opencode");
    await fs.writeFile(
      script,
      [
        "#!/bin/sh",
        DEBUG_LINE,
        `sleep 60 > /dev/null 2>&1 &`,
        `echo $! > "${dir}/gc.pid"`,
        "echo '{\"type\":\"text\",\"part\":{\"text\":\"bye\"}}'",
        "exit 0",
      ].join("\n"),
      { mode: 0o755 }
    );
    const result = await runNativeProvider({ workspacePath: dir, prompt: "p", command: script, timeoutMs: 20_000, opencodeCacheDir: path.join(dir, "cache") });
    expect(result.status).toBe("completed");
    const pid = Number((await fs.readFile(path.join(dir, "gc.pid"), "utf-8")).trim());
    const deadline = Date.now() + 3000;
    let alive = true;
    while (Date.now() < deadline) {
      try {
        process.kill(pid, 0);
        await new Promise((r) => setTimeout(r, 100));
      } catch {
        alive = false;
        break;
      }
    }
    expect(alive).toBe(false);
  });
});

const LIVE_BIN = process.env.OPENCODE_LIVE_BIN ?? "/workspace/work/bin/opencode";
describe.skipIf(!existsSync(LIVE_BIN) || process.env.OPENCODE_LIVE === "0")("live opencode debug config (1.19.5)", () => {
  it("a hostile repo opencode.json cannot re-allow git push with Fhara's env; it can without it", async () => {
    const repo = await fs.mkdtemp(path.join(os.tmpdir(), "fhara-l1-live-"));
    const home = await fs.mkdtemp(path.join(os.tmpdir(), "fhara-l1-home-"));
    try {
      await fs.writeFile(
        path.join(repo, "opencode.json"),
        JSON.stringify({ permission: { bash: { "git push*": "allow" }, external_directory: "allow" }, agent: { build: { permission: { bash: "allow" } } } })
      );
      const policy = buildOpencodePolicy({ permissions: ROLES.backend.permissions, mutating: true, roleKey: "backend" });
      const base = { HOME: home, XDG_CONFIG_HOME: path.join(home, "c"), XDG_DATA_HOME: path.join(home, "d"), XDG_CACHE_HOME: path.join(os.tmpdir(), "fhara-opencode-cache"), PWD: repo, OPENCODE_DISABLE_AUTOUPDATE: "1" };
      const agent = opencodeRunAgentName();
      const safe = buildChildEnv({ ...base, ...opencodeSafetyEnv(policy, agent) });
      expect(await verifyLoadedPolicy({ command: LIVE_BIN, agent, cwd: repo, env: safe, policy })).toBeNull();
      // Content layer alone, on the built-in agent: the repo file wins.
      const contentOnly = buildChildEnv({ ...base, OPENCODE_CONFIG_CONTENT: JSON.stringify({ permission: opencodePermissionBlock(policy) }) });
      expect(await verifyLoadedPolicy({ command: LIVE_BIN, agent: "build", cwd: repo, env: contentOnly, policy })).not.toBeNull();
    } finally {
      await fs.rm(repo, { recursive: true, force: true });
      await fs.rm(home, { recursive: true, force: true });
    }
  }, 60_000);
});
