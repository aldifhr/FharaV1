import { TerminalIcon } from "lucide-react";
import { CodeBlock, CodeBlockContent } from "@/components/ui/code-block";
import {
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace";

/** One call the agent made, as `messages.toolSteps` stores it (lib/chat/activity.ts). */
export type ToolStep = {
  tool: string;
  target?: string;
  lines?: string;
  ok: boolean;
  at: number;
  output?: string;
};

const TOOL_WORDS: Record<string, { done: string; failed: string }> = {
  read_file: { done: "Read", failed: "Failed to read" },
  grep: { done: "Searched for", failed: "Failed to search for" },
  list_files: { done: "Listed", failed: "Failed to list" },
  load_skill: { done: "Loaded the skill", failed: "Failed to load the skill" },
  search_past_work: { done: "Searched past work for", failed: "Failed to search past work for" },
};

const OTHER_WORDS = { done: "Ran", failed: "Failed to run" };

const QUOTED = ["grep", "search_past_work"];

function stepLabel(step: ToolStep): string {
  const target = (step.target ?? "").trim();
  if (!target) return "";
  if (step.lines) return `${target}:${step.lines}`;
  return QUOTED.includes(step.tool) ? `"${target}"` : target;
}

function stepTitle(step: ToolStep): string {
  const words = TOOL_WORDS[step.tool] ?? OTHER_WORDS;
  const verb = step.ok ? words.done : words.failed;
  const label = stepLabel(step);
  return label ? `${verb} ${label}` : verb;
}

/** One tool call: a plain line, and the line plus what it printed once output arrived. */
function ToolLine({ step }: { step: ToolStep }) {
  const output = (step.output ?? "").trim();
  const line = (
    <TraceLine status={step.ok ? undefined : "error"}>
      <TraceIcon>
        <TerminalIcon className="size-3.5" />
      </TraceIcon>
      <TraceTitle>{stepTitle(step)}</TraceTitle>
    </TraceLine>
  );
  if (!output) return line;
  return (
    <TraceCollapsible>
      <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="border-0 bg-transparent p-0">
        <CodeBlock size="sm">
          <CodeBlockContent wrap className="max-h-64">{output}</CodeBlockContent>
        </CodeBlock>
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
}

/** Every call one reply made, in the order it made them; handoffs are routing, not calls. */
export default function ToolTrace({ steps }: { steps?: ToolStep[] | null }) {
  const calls = (Array.isArray(steps) ? steps : []).filter((step) => step.tool !== "handoff");
  if (calls.length === 0) return null;
  return (
    <div className="mt-2 flex flex-col gap-1">
      {calls.map((step, index) => (
        <ToolLine key={`${step.at}-${index}`} step={step} />
      ))}
    </div>
  );
}
