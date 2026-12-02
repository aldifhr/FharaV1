/**
 * The governed host tools an agent can be granted (plan 036).
 *
 * The names are the ones the worker's governance registry and the Agent Reach web
 * tool use. This list only names the tools; whether a role may use one is the
 * role table's `permissions` (`lib/roles.ts`), which the worker enforces
 * (`utils/rolePolicy.ts` `mayUseWebReach`, `writeDenial`, `shellDenial`). An
 * agent only gets a tool when its `supportedTools` holds the name AND its role
 * grants it — so a tool listed here is never a grant by itself.
 *
 * Pure TS: imported by the web app (`@/api/functions/lib/toolNames`).
 */

export interface AgentToolOption {
  name: string;
  label: string;
  hint: string;
}

export const AGENT_TOOL_OPTIONS: readonly AgentToolOption[] = [
  {
    name: "read_file",
    label: "Read files",
    hint: "Read a file inside the workspace (sandbox-checked).",
  },
  {
    name: "write_file",
    label: "Write files",
    hint: "Stage a write inside the workspace (still needs the approval gate).",
  },
  {
    name: "run_command",
    label: "Run commands",
    hint: "Run an exact-allowlisted command (still needs the approval gate).",
  },
  {
    name: "web_reach",
    label: "Web research",
    hint: "Read public web content through Agent Reach (read-only, public channels only).",
  },
];

export const AGENT_TOOL_NAMES: readonly string[] = AGENT_TOOL_OPTIONS.map((option) => option.name);
