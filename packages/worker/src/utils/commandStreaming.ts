/**
 * Which commands stream through a PTY instead of a one-shot exec.
 *
 * This is a PERFORMANCE choice, not a permission one. Plan 024 removed the
 * hardcoded command allowlist entirely: what may run is decided by the approval
 * row (`apps/api/functions/lib/commandRules.ts`) under the task's permission
 * mode, and by the two hard denies that stay — the L2 shell guard
 * (`utils/shellGuard.ts`, environment dumps and credential files) and the
 * dangerous-command rules (never "Always allow").
 *
 * So this list only answers "does this need the live tail?": an install or a
 * test run prints progress and can outlive a one-shot exec, a read like
 * `git status` returns in one go.
 */

/** Commands that answer in one shot: exec, no PTY, no live tail. */
const ONE_SHOT_ARGV: Readonly<Record<string, ReadonlyArray<ReadonlyArray<string>>>> = {
  git: [
    ["status"],
    ["status", "--short"],
    ["status", "-sb"],
    ["branch", "--show-current"],
    ["diff"],
    ["diff", "--no-color"],
    ["diff", "--stat"],
    ["log", "--oneline", "-n", "20"],
    ["fetch"],
    ["pull"],
    ["pull", "--ff-only"],
    ["pull", "--rebase"],
  ],
  node: [["--version"]],
};

/** Split a command line back into argv; null when it is not a one-shot line. */
export function isOneShotCommand(command: string, args: string[]): boolean {
  const oneShot = ONE_SHOT_ARGV[command];
  if (!oneShot) return false;
  return oneShot.some(
    (candidate) => candidate.length === args.length && candidate.every((value, index) => value === args[index])
  );
}

/**
 * True when the command should stream through the PTY. Everything that is not a
 * known one-shot read does: an install, a build, a test run, `git push`.
 */
export function isInteractiveCommand(command: string, args: string[]): boolean {
  return !isOneShotCommand(command, args);
}

/** Every one-shot command line ("git status", "node --version"), for tests. */
export function oneShotCommandLines(): string[] {
  return Object.entries(ONE_SHOT_ARGV).flatMap(([command, variants]) =>
    variants.map((args) => [command, ...args].join(" "))
  );
}
