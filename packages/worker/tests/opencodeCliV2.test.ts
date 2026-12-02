/**
 * L1 on OpenCode 2.x: a run on a real OpenCode 2.4.3 (the copy on PATH on
 * 2026-12-01) was refused before it started, because `opencode debug agent
 * <name>` no longer exists in 2.x — the CLI answered `Unknown subcommand
 * "agent"` and exited 1, and the post-load check read that as "the loaded
 * rules cannot be read" (fail closed, so every 2.x run failed).
 *
 * Measured on that CLI with Fhara's own OPENCODE_CONFIG_CONTENT (scratch
 * HOME, OPENCODE_DISABLE_PROJECT_CONFIG=1):
 *  - `opencode debug agents --standalone` prints a JSON array of agents,
 *    each with its flattened rules as `{action, resource, effect}`; the
 *    per-run agent is there with Fhara's rules appended last, `bash`
 *    normalized to `shell` and `task` to `subagent`.
 *  - without `--standalone` the command (and `run`) attaches to the user's
 *    shared background server, which owns another config and permissions.
 *  - `run` has no `--dir`; the spawn cwd is the project.
 */
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ROLES } from "@/api/functions/lib/roles";
import { buildOpencodePolicy, flattenPermissionBlock, opencodePermissionBlock, parseRuleObjects, type OpencodeRuleRow, type OpencodePolicy } from "@/execution/opencodePolicy";
import {
  nativeArgv,
  opencodeGenerationFromVersion,
  parseDebugAgents,
  runNativeProvider,
  verifyLoadedPolicy,
  type SpawnImpl,
} from "@/execution/nativeProvider";

const LLM = { provider: "openai-compatible", model: "nous", baseUrl: "http://llm.local/v1", apiKey: "sk-v2-SECRET-123456" };
const POLICY = buildOpencodePolicy({ permissions: ROLES.backend.permissions, mutating: true, roleKey: "backend" });

/** v2 answers probes under its own action names (`bash` is `shell`, `task` is `subagent`). */
function v2Action(permission: string): string {
  if (permission === "bash") return "shell";
  if (permission === "task") return "subagent";
  return permission;
}

/** Fhara's own rules the way `opencode debug agents` reports them on 2.x. */
function fharaV2Rules(policy: OpencodePolicy): Array<{ action: string; resource: string; effect: string }> {
  return flattenPermissionBlock(opencodePermissionBlock(policy)).map((row) => ({
    action: v2Action(row.permission),
    resource: row.pattern,
    effect: row.action,
  }));
}

function debugAgentsJson(agentId: string, rules: Array<{ action: string; resource: string; effect: string }>): string {
  return JSON.stringify([{ id: "build", permissions: [{ action: "*", resource: "*", effect: "allow" }] }, { id: agentId, permissions: rules }], null, 2);
}

/** The run agent's unguessable name, read from the env the run will hand the CLI. */
function agentFromEnv(env: NodeJS.ProcessEnv | undefined): string {
  const content = JSON.parse(env?.OPENCODE_CONFIG_CONTENT ?? "{}") as { agent?: Record<string, unknown> };
  return Object.keys(content.agent ?? {})[0] ?? "";
}

describe("opencodeGenerationFromVersion", () => {
  it("reads the major version and stays on v1 when it cannot", () => {
    expect(opencodeGenerationFromVersion("2.4.3")).toBe("v2");
    expect(opencodeGenerationFromVersion("opencode v2.4.3\n")).toBe("v2");
    expect(opencodeGenerationFromVersion("3.0.0-beta.1")).toBe("v2");
    expect(opencodeGenerationFromVersion("1.19.5")).toBe("v1");
    expect(opencodeGenerationFromVersion("opencode 1.18.30")).toBe("v1");
    expect(opencodeGenerationFromVersion("")).toBe("v1");
    expect(opencodeGenerationFromVersion(undefined)).toBe("v1");
    expect(opencodeGenerationFromVersion("a shim that prints an event")).toBe("v1");
  });
});

describe("nativeArgv on 2.x", () => {
  it("passes --standalone, keeps --agent and -m, and drops --dir", () => {
    const args = nativeArgv("opencode", ["msg", "-f", "/tmp/p.md"], {
      agent: "fhara-abc123",
      model: "opencode/hy4-flash-free",
      dir: "/tmp/work",
      generation: "v2",
    }).args;
    expect(args[0]).toBe("run");
    expect(args).toContain("--standalone");
    expect(args).toContain("--format");
    expect(args[args.indexOf("--agent") + 1]).toBe("fhara-abc123");
    expect(args[args.indexOf("-m") + 1]).toBe("opencode/hy4-flash-free");
    expect(args).not.toContain("--dir");
    expect(args).not.toContain("/tmp/work");
    expect(args.slice(-3)).toEqual(["msg", "-f", "/tmp/p.md"]);
  });

  it("keeps the 1.x argv unchanged", () => {
    const args = nativeArgv("opencode", ["msg"], { agent: "fhara-abc123", dir: "/tmp/work" }).args;
    expect(args).toEqual(["run", "--format", "json", "--agent", "fhara-abc123", "--dir", "/tmp/work", "msg"]);
    expect(args).not.toContain("--standalone");
  });
});

describe("2.x debug agents parsing", () => {
  it("reads each agent and its {action, resource, effect} rows", () => {
    const agents = parseDebugAgents(debugAgentsJson("fhara-abc123", fharaV2Rules(POLICY)));
    expect(agents?.map((a) => a.id)).toEqual(["build", "fhara-abc123"]);
    const rows = parseRuleObjects(agents?.[1]?.permissions);
    expect(rows?.length).toBeGreaterThan(0);
    // The backend role may run shell commands; subagents stay denied.
    expect(rows).toContainEqual({ permission: "shell", pattern: "*", action: "allow" });
    expect(rows).toContainEqual({ permission: "shell", pattern: "git push*", action: "deny" });
    expect(rows).toContainEqual({ permission: "subagent", pattern: "*", action: "deny" });
  });

  it("refuses anything that is not a ruleset (fail closed)", () => {
    expect(parseDebugAgents("not json")).toBeNull();
    expect(parseDebugAgents('{"agents":[]}')).toBeNull();
    expect(parseDebugAgents('[{"name":"no id"}]')).toBeNull();
    expect(parseRuleObjects(undefined)).toBeNull();
    expect(parseRuleObjects([{ action: "shell", resource: "*" }])).toBeNull();
    expect(parseRuleObjects([{ action: "shell", resource: "*", effect: "maybe" }])).toBeNull();
    expect(parseRuleObjects([{ action: 1, resource: "*", effect: "deny" }])).toBeNull();
  });
});

describe("verifyLoadedPolicy on 2.x", () => {
  const agent = "fhara-abc123";

  function spawnDebug(rows: Array<{ action: string; resource: string; effect: string }>, options: { code?: number; stderr?: string; id?: string } = {}): SpawnImpl {
    return async (_command, args) => {
      expect(args).toEqual(["debug", "agents", "--standalone"]);
      return {
        stdout: options.code ? "" : debugAgentsJson(options.id ?? agent, rows),
        stderr: options.stderr ?? "",
        code: options.code ?? 0,
      };
    };
  }

  it("accepts Fhara's own rules (agent rules appended last, bash as shell, task as subagent)", async () => {
    const violation = await verifyLoadedPolicy({
      command: "opencode",
      agent,
      cwd: os.tmpdir(),
      env: {},
      policy: POLICY,
      generation: "v2",
      spawnImpl: spawnDebug(fharaV2Rules(POLICY)),
    });
    expect(violation).toBeNull();
  });

  it("refuses a ruleset that re-allows git push after Fhara's deny", async () => {
    const violation = await verifyLoadedPolicy({
      command: "opencode",
      agent,
      cwd: os.tmpdir(),
      env: {},
      policy: POLICY,
      generation: "v2",
      spawnImpl: spawnDebug([...fharaV2Rules(POLICY), { action: "shell", resource: "git push*", effect: "allow" }]),
    });
    expect(violation).toMatch(/bash "git push origin main" is "allow"/);
  });

  it("refuses a loaded agent Fhara's rules are not in, and reports the CLI's own error", async () => {
    const missing = await verifyLoadedPolicy({
      command: "opencode",
      agent,
      cwd: os.tmpdir(),
      env: {},
      policy: POLICY,
      generation: "v2",
      spawnImpl: spawnDebug(fharaV2Rules(POLICY), { id: "build" }),
    });
    expect(missing).toMatch(/did not load agent "fhara-abc123"/);

    const failed = await verifyLoadedPolicy({
      command: "opencode",
      agent,
      cwd: os.tmpdir(),
      env: {},
      policy: POLICY,
      generation: "v2",
      spawnImpl: spawnDebug([], { code: 1, stderr: 'ERROR\n  Unknown subcommand "agent"\n' }),
    });
    expect(failed).toMatch(/could not read OpenCode's loaded agent rules \(exit 1\): ERROR/);
  });
});

describe("runNativeProvider on 2.x", () => {
  let cacheDir: string;
  beforeEach(async () => {
    cacheDir = await fs.mkdtemp(path.join(os.tmpdir(), "fhara-v2-cache-"));
  });
  afterEach(async () => {
    await fs.rm(cacheDir, { recursive: true, force: true });
  });

  function spawnRun(rules: (agentId: string) => Array<{ action: string; resource: string; effect: string }>): { impl: SpawnImpl; calls: string[][] } {
    const calls: string[][] = [];
    const impl: SpawnImpl = async (_command, args, options) => {
      calls.push(args);
      if (args[0] === "debug") return { stdout: debugAgentsJson(agentFromEnv(options.env), rules(agentFromEnv(options.env))), stderr: "", code: 0 };
      return { stdout: '{"type":"text","part":{"text":"done"}}', stderr: "", code: 0 };
    };
    return { impl, calls };
  }

  it("checks debug agents --standalone, then runs with --standalone and no --dir", async () => {
    const { impl, calls } = spawnRun(() => fharaV2Rules(POLICY));
    const result = await runNativeProvider({
      workspacePath: os.tmpdir(),
      prompt: "p",
      llm: LLM,
      policy: POLICY,
      spawnImpl: impl,
      verifyPolicy: true,
      cliGeneration: "v2",
      opencodeCacheDir: cacheDir,
    });
    expect(result.status).toBe("completed");
    expect(calls[0]).toEqual(["debug", "agents", "--standalone"]);
    const runArgs = calls[1]!;
    expect(runArgs).toContain("--standalone");
    expect(runArgs).not.toContain("--dir");
    expect(runArgs[runArgs.indexOf("--agent") + 1]).toMatch(/^fhara-[0-9a-f]{12}$/);
    expect(result.output).toBe("done");
  });

  it("refuses before the run when a 2.x ruleset is looser than Fhara's", async () => {
    const { impl, calls } = spawnRun(() => [...fharaV2Rules(POLICY), { action: "shell", resource: "git push*", effect: "allow" }]);
    const result = await runNativeProvider({
      workspacePath: os.tmpdir(),
      prompt: "p",
      llm: LLM,
      policy: POLICY,
      spawnImpl: impl,
      verifyPolicy: true,
      cliGeneration: "v2",
      opencodeCacheDir: cacheDir,
    });
    expect(result.status).toBe("failed");
    expect(result.output).toMatch(/run refused: .*git push/);
    expect(calls.some((args) => args[0] === "run")).toBe(false);
  });
});

// Keeps the type import used without widening the assertions above.
export type V2RuleRow = OpencodeRuleRow;
