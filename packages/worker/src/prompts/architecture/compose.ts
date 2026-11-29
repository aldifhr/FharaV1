/**
 * The canonical architecture prompts as strings.
 *
 * A bundled or deployed worker cannot read files at run time, so the markdown
 * sources are bundled by `npm run prompts:architecture`
 * (scripts/build-architecture-prompts.ts) into data.ts. Edit the .md file, then
 * regenerate; tests/architecturePrompts.test.ts fails when the two drift apart.
 */
import { ARCHITECTURE_PROMPTS } from "./data";

function text(name: string): string {
  const prompt = ARCHITECTURE_PROMPTS[name];
  if (prompt === undefined) throw new Error(`No bundled architecture prompt: ${name}`);
  return prompt;
}

export const systemPrompt = (): string => text("SYSTEM_PROMPT.md");
export const ctoRolePrompt = (): string => text("CTO_ROLE_PROMPT.md");
export const leadRolePrompt = (): string => text("LEAD_ROLE_PROMPT.md");
export const qaRolePrompt = (): string => text("QA_ROLE_PROMPT.md");
export const outputFormatPrompt = (): string => text("OUTPUT_FORMAT.md");

export const SPECIALIST_ROLES = ["frontend", "backend", "designer", "devops", "growth"] as const;
export type SpecialistRole = (typeof SPECIALIST_ROLES)[number];

/** Literal section reader: the key on its own line, then text until a blank line. */
function section(source: string, key: string): string {
  const start = source.indexOf(`${key}:\n`);
  if (start < 0) return "";
  const after = start + key.length + 2;
  const end = source.indexOf("\n\n", after);
  return source.slice(after, end < 0 ? source.length : end).trim();
}

export function specialistRolePrompt(role: SpecialistRole): string {
  const config = text(`roles/${role}.md`);
  return text("SPECIALIST_ROLE_PROMPT.md")
    .split("{{ROLE_NAME}}")
    .join(section(config, "ROLE_NAME"))
    .split("{{ROLE_EXPERTISE}}")
    .join(section(config, "ROLE_EXPERTISE"))
    .split("{{ROLE_RESPONSIBILITIES}}")
    .join(section(config, "ROLE_RESPONSIBILITIES"));
}

export interface TaskPromptFields {
  taskId: string;
  title: string;
  role: string;
  objective: string;
  description: string;
  scope: string;
  projectContext: string;
  dependencies: string;
  expectedOutput: string;
  acceptanceCriteria: string;
  constraints: string;
}

export function taskPrompt(fields: TaskPromptFields): string {
  const values: Record<string, string> = {
    TASK_ID: fields.taskId,
    TASK_TITLE: fields.title,
    ASSIGNED_ROLE: fields.role,
    TASK_OBJECTIVE: fields.objective,
    TASK_DESCRIPTION: fields.description,
    TASK_SCOPE: fields.scope,
    PROJECT_CONTEXT: fields.projectContext,
    TASK_DEPENDENCIES: fields.dependencies,
    EXPECTED_OUTPUT: fields.expectedOutput,
    ACCEPTANCE_CRITERIA: fields.acceptanceCriteria,
    TASK_CONSTRAINTS: fields.constraints,
  };
  let prompt = text("TASK_PROMPT.md");
  for (const [key, value] of Object.entries(values)) {
    prompt = prompt.split(`{{${key}}}`).join(value);
  }
  return prompt;
}
