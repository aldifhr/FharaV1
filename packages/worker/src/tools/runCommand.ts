import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { buildChildEnv } from "@/api/functions/lib/childEnv";
import { ensurePackageManifest, resolveCommandCwd } from "@/tools/commandWorkspace";
import { redactText } from "@/utils/redact";
import { shellGuardDecisionForArgv } from "@/utils/shellGuard";
import { isSandboxDenial, SandboxUnavailableError, sandboxStatus, wrapCommand } from "@/tools/osSandbox";

const execFileAsync = promisify(execFile);

/**
 * Commands whose executables are shell shims (`.cmd`/`.bat`) on Windows and
 * therefore cannot be spawned directly via `execFile` without a shell.
 * `git` and `node` ship as real executables, so they run without a shell on
 * every platform. `npm`/`npx` are shims on Windows only — they need `shell: true`.
 */
const SHELL_REQUIRED_COMMANDS = new Set(["npm", "npx"]);

export function shouldUseShell(command: string): boolean {
  return SHELL_REQUIRED_COMMANDS.has(command);
}

/**
 * The one place a non-PTY command process is started. D6: the argv goes
 * through the bwrap sandbox (tools/osSandbox.ts) unless the mode is off or
 * the user approved an unconfined rerun; a non-off mode without bwrap
 * rejects with SandboxUnavailableError instead of running unconfined.
 */
export function execCommandProcess(
  command: string,
  args: string[],
  cwd: string,
  signal?: AbortSignal,
  options: { unconfined?: boolean; chdir?: string } = {}
): Promise<{ stdout: string; stderr: string }> {
  const chdir = options.chdir ?? cwd;
  const wrapped = wrapCommand(command, args, cwd, {
    unconfined: options.unconfined,
    chdir,
    writableRoot: cwd,
  });
  if (wrapped.kind === "unavailable") return Promise.reject(new SandboxUnavailableError(wrapped.message));
  return execFileAsync(wrapped.command, wrapped.args, {
    cwd: chdir,
    timeout: 120_000,
    maxBuffer: 10 * 1024 * 1024,
    // bwrap execs the real binary itself; a shell would re-split the argv.
    shell: wrapped.kind === "sandboxed" ? false : shouldUseShell(command),
    windowsHide: true,
    env: buildChildEnv(),
    // Task cancellation (Phase 4): execFile kills the child when the
    // signal fires; the rejection lands in runCommand's catch like any
    // other command failure.
    signal,
  });
}

/** Set when the sandbox refused the command: a denied write, or no usable bwrap. */
export type SandboxRefusal = "denied" | "unavailable";

export interface RunCommandOptions {
  signal?: AbortSignal;
  unconfined?: boolean;
  /**
   * Plan 024: the approval row for this exact argv. There is no hardcoded
   * command list any more, so this is the only thing that lets a command run;
   * a caller without one is a bug and fails closed.
   */
  approved?: boolean;
}

export async function runCommand(
  workspaceRoot: string,
  command: string,
  args: string[] = [],
  options: RunCommandOptions = {}
): Promise<{ stdout: string; stderr: string; sandbox?: SandboxRefusal }> {
  // L2: never run a command that dumps the environment or a credential file, in
  // any mode and with any approval. A hard deny, not a policy.
  const guard = shellGuardDecisionForArgv(command, args);
  if (guard) {
    throw new Error(`Command blocked by rule ${guard.rule} (${guard.reason}): ${command} ${args.join(" ")}`);
  }
  if (!options.approved) {
    throw new Error(`Command blocked (no approval recorded): ${command} ${args.join(" ")}`);
  }
  try {
    const cwd = resolveCommandCwd(workspaceRoot);
    ensurePackageManifest(cwd, command, args);
    const { stdout, stderr } = await execCommandProcess(command, args, workspaceRoot, options.signal, {
      unconfined: options.unconfined,
      chdir: cwd,
    });
    // L2: output leaves the worker (chat, events): mask secrets first.
    return { stdout: redactText(stdout), stderr: redactText(stderr) };
  } catch (err: any) {
    const stdout = String(err?.stdout ?? "");
    const stderr = String(err?.stderr ?? err?.message ?? String(err));
    const sandbox: SandboxRefusal | undefined =
      err instanceof SandboxUnavailableError
        ? "unavailable"
        : !options.unconfined && sandboxStatus().active && isSandboxDenial(`${stdout}\n${stderr}`)
          ? "denied"
          : undefined;
    return { stdout: redactText(stdout), stderr: redactText(stderr), ...(sandbox ? { sandbox } : {}) };
  }
}
