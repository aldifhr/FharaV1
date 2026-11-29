/** The exact JSON reply the shell agent must give (the strict output contract). */
export const SHELL_JSON_SCHEMA =
  '{"command":"<binary>","args":["<arg>", ...]}';

/** The refusal shape, for a request no single command can serve. */
export const SHELL_REFUSAL_SCHEMA = '{"command":null,"reason":"<one line>"}';

/**
 * The shell agent's instruction. Plan 024: there is no command list to pick
 * from — the agent proposes the command the task needs and the approval row
 * (or the task's permission mode) decides whether it runs.
 */
export function shellInstruction(): string {
  return [
    "You choose ONE command for the worker to run. You do not run it yourself.",
    "Reply with a single-line JSON object and nothing else (no prose, no code fence):",
    SHELL_JSON_SCHEMA,
    'Example: "run the tests" -> {"command":"npm","args":["run","test"]}',
    'Example: "install Next.js" -> {"command":"npx","args":["create-next-app@latest","."]}',
    'Example: "check what changed" -> {"command":"git","args":["status","--short"]}',
    "",
    "Propose the command the task actually needs: a package install, a toolchain,",
    "a build, a test run, a git read. There is no list to choose from; the worker",
    "asks the user (or the task's permission mode) before anything runs.",
    "",
    "Rules:",
    "- argv is one program plus literal arguments: no pipes, redirects, `&&`, `;` or",
    "  `sh -c`. The worker spawns the program itself, without a shell.",
    "- Never propose a command that dumps the environment, exports a secret or reads a",
    "  credential file (.env, ~/.ssh, ~/.aws): the worker refuses those outright.",
    "- When the task needs no command at all (a question, or work another agent does),",
    `  reply instead with ${SHELL_REFUSAL_SCHEMA} and the orchestrator replans.`,
  ].join("\n");
}

/** User content of the shell call. */
export function shellUserContent(instruction: string, command: string): string {
  return `${instruction}\n\nTask: ${command}`;
}

/**
 * One-shot repair: the previous reply was not the JSON contract. Re-asks with
 * the exact schema, the examples and the refusal shape; the reply is parsed
 * once more and the subtask fails if it is still not valid.
 */
export function shellRepairContent(previousReply: string): string {
  const shown = previousReply.trim().slice(0, 500) || "(empty)";
  return [
    "Your previous reply was not valid. It must be exactly one JSON object and nothing else.",
    `Previous reply: ${shown}`,
    "",
    `Schema: ${SHELL_JSON_SCHEMA}`,
    'Example: {"command":"npm","args":["run","test"]}',
    `If the task needs no command at all: ${SHELL_REFUSAL_SCHEMA}`,
    "",
    "Reply now with the JSON object only.",
  ].join("\n");
}

export type ShellReply =
  | { kind: "command"; command: string; args: string[] }
  | { kind: "refusal"; reason: string };

/**
 * Parse the shell agent's reply against the contract. A code fence around the
 * object is tolerated; anything else that is not the schema is null (invalid
 * reply, the caller repairs once and then fails). `{"command":null,...}` is an
 * explicit refusal, never retried.
 */
export function parseShellReply(content: string): ShellReply | null {
  const normalized = content.replace(/```(?:json)?/gi, "").trim();
  const match = normalized.match(/\{[\s\S]*\}/);
  if (!match) return null;
  let parsed: { command?: unknown; args?: unknown; reason?: unknown };
  try {
    parsed = JSON.parse(match[0]) as typeof parsed;
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  if (parsed.command === null) {
    const reason = typeof parsed.reason === "string" && parsed.reason.trim() ? parsed.reason.trim() : "no command fits the task";
    return { kind: "refusal", reason: reason.slice(0, 500) };
  }
  const command = typeof parsed.command === "string" ? parsed.command.trim() : "";
  if (!command || !Array.isArray(parsed.args)) return null;
  if (!parsed.args.every((arg) => typeof arg === "string")) return null;
  return { kind: "command", command, args: (parsed.args as string[]).map((arg) => arg.trim()) };
}
