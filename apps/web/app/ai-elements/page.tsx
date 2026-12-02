import { useState, type ReactNode } from "react";
import {
  CheckIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CopyIcon,
  FileTextIcon,
  GitCommitIcon,
  LoaderCircleIcon,
  MoreHorizontalIcon,
  RefreshCcwIcon,
  TerminalIcon,
  XIcon,
} from "lucide-react";
import AppShell from "@/components/shell/AppShell";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import {
  Attachment,
  AttachmentAction,
  AttachmentActions,
  AttachmentContent,
  AttachmentDescription,
  AttachmentGroup,
  AttachmentMedia,
  AttachmentTitle,
} from "@/components/ui/attachment";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockContent,
  CodeBlockCopyButton,
  CodeBlockHeader,
  CodeBlockLine,
  CodeBlockTitle,
} from "@/components/ui/code-block";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/components/ui/hover-card";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemSeparator,
  ItemTitle,
} from "@/components/ui/item";
import { Marker, MarkerContent, MarkerIcon } from "@/components/ui/marker";
import { Message, MessageContent, MessageFooter } from "@/components/ui/message";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller";
import { Progress, ProgressLabel, ProgressValue } from "@/components/ui/progress";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace";
import { useHighlightedCode } from "@/hooks/use-highlighted-code";

/**
 * The shadcn AI Elements, each one on its own so the whole set can be looked at
 * in the real theme before it is dropped into a screen. The pieces are the
 * shadcn/ui components the patterns are built from (`components/ui`), composed
 * the way https://ui.shadcn.com/docs/ai-elements composes them.
 */

function Section({
  title,
  hint,
  children,
}: {
  title: string;
  hint: string;
  children: ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-2xl border border-line bg-panel shadow-card">
      <div className="border-b border-line px-4 py-3">
        <h2 className="text-[13.5px] font-medium text-ink">{title}</h2>
        <p className="mt-0.5 text-[12px] text-ink-3">{hint}</p>
      </div>
      <div className="px-4 py-4">{children}</div>
    </section>
  );
}

/** A ghost icon button with a tooltip, as every message action is. */
function IconAction({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button variant="ghost" size="icon-xs" aria-label={label} onClick={onClick} />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/** Copy writes the value and the icon turns into a check for a moment. */
function CopyAction({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <IconAction
      label={copied ? "Copied" : label}
      onClick={() => {
        navigator.clipboard
          .writeText(value)
          .then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 2000);
          })
          .catch(() => setCopied(false));
      }}
    >
      {copied ? <CheckIcon /> : <CopyIcon />}
    </IconAction>
  );
}

const TURNS = [
  { id: "turn-1", from: "user" as const, text: "Run the checks before I push this." },
  {
    id: "turn-2",
    from: "agent" as const,
    text: "The web typecheck passes. I left the build to the gate, since it bundles every page.",
  },
  { id: "turn-3", from: "user" as const, text: "Good. Push it and open a pull request." },
];

/** Chat: the thread, with the person's turn as the scroll anchor. */
function ChatSection() {
  return (
    <Section title="Chat" hint="The thread. Message Scroller keeps your place while a reply streams.">
      <MessageScrollerProvider>
        <MessageScroller className="h-64 overflow-hidden rounded-xl border border-line bg-canvas">
          <MessageScrollerViewport>
            <MessageScrollerContent className="gap-4 px-4 py-4">
              {TURNS.map((turn) =>
                turn.from === "user" ? (
                  <MessageScrollerItem key={turn.id} messageId={turn.id} scrollAnchor>
                    <Message align="end">
                      <MessageContent>
                        <Bubble align="end" variant="muted">
                          <BubbleContent>{turn.text}</BubbleContent>
                        </Bubble>
                      </MessageContent>
                    </Message>
                  </MessageScrollerItem>
                ) : (
                  <MessageScrollerItem key={turn.id} messageId={turn.id}>
                    <Message>
                      <MessageContent>
                        <p className="text-[13.5px] leading-relaxed text-ink-2">{turn.text}</p>
                      </MessageContent>
                    </Message>
                  </MessageScrollerItem>
                )
              )}
            </MessageScrollerContent>
          </MessageScrollerViewport>
          <MessageScrollerButton />
        </MessageScroller>
      </MessageScrollerProvider>
    </Section>
  );
}

/** Message: one turn, the reply with the actions that sit under it. */
function MessageSection() {
  const [retries, setRetries] = useState(0);
  const reply = "Everything that changed is in the diff on the right. Nothing outside apps/web moved.";
  return (
    <Section title="Message" hint="One turn: the person's bubble, then the reply and its actions.">
      <div className="flex flex-col gap-6">
        <Message align="end">
          <MessageContent>
            <Bubble align="end" variant="muted">
              <BubbleContent>What did you change?</BubbleContent>
            </Bubble>
          </MessageContent>
        </Message>
        <Message>
          <MessageContent>
            <p className="text-[13.5px] leading-relaxed text-ink-2">{reply}</p>
            <MessageFooter>
              <CopyAction value={reply} label="Copy reply" />
              <IconAction label="Retry the turn" onClick={() => setRetries((count) => count + 1)}>
                <RefreshCcwIcon />
              </IconAction>
              {retries > 0 ? (
                <span className="text-[11.5px] text-ink-3">retried {retries}×</span>
              ) : null}
            </MessageFooter>
          </MessageContent>
        </Message>
      </div>
    </Section>
  );
}

/** Reasoning: the model's thinking, collapsed once the turn is done. */
function ReasoningSection() {
  const [running, setRunning] = useState(false);
  const [open, setOpen] = useState(false);
  const text =
    "The chat already has a message list, so the scroller only has to keep the person's turn at the top while the reply streams under it.";
  return (
    <Section title="Reasoning" hint="The agent's thinking as it streams, expandable while it runs.">
      <Trace>
        <TraceCollapsible open={open} onOpenChange={setOpen}>
          <TraceCollapsibleTrigger>
            <TraceLine status={running ? "running" : undefined}>
              <TraceIcon>
                {running ? <LoaderCircleIcon className="size-3.5 animate-spin" /> : <CircleCheckIcon className="size-3.5" />}
              </TraceIcon>
              <TraceTitle className={running ? "thinking-shimmer" : undefined}>
                {running ? "Thinking" : "Thought"}
              </TraceTitle>
            </TraceLine>
          </TraceCollapsibleTrigger>
          <TraceCollapsibleContent>{text}</TraceCollapsibleContent>
        </TraceCollapsible>
      </Trace>
      <Button
        variant="outline"
        size="xs"
        className="mt-3"
        onClick={() => {
          setRunning(!running);
          setOpen(true);
        }}
      >
        {running ? "Finish the thought" : "Stream it again"}
      </Button>
    </Section>
  );
}

/** Tool: a command the agent ran, highlighted, with a copy button. */
function ToolSection() {
  const command = "pnpm --filter @fhara/web typecheck\n$ tsc --noEmit\n\n# no errors";
  const lines = useHighlightedCode(command, "bash");
  return (
    <Section title="Tool" hint="A command the agent ran, from input to output, in a code block.">
      <Trace>
        <TraceCollapsible defaultOpen>
          <TraceCollapsibleTrigger>
            <TraceLine>
              <TraceIcon>
                <TerminalIcon className="size-3.5" />
              </TraceIcon>
              <TraceTitle>Ran pnpm --filter @fhara/web typecheck</TraceTitle>
            </TraceLine>
          </TraceCollapsibleTrigger>
          <TraceCollapsibleContent>
            <CodeBlock size="sm">
              <CodeBlockHeader>
                <CodeBlockTitle>bash</CodeBlockTitle>
                <CodeBlockActions>
                  <CodeBlockCopyButton value={command} />
                </CodeBlockActions>
              </CodeBlockHeader>
              <CodeBlockContent>
                {lines.map((line, index) => (
                  <CodeBlockLine key={index}>{line}</CodeBlockLine>
                ))}
              </CodeBlockContent>
            </CodeBlock>
          </TraceCollapsibleContent>
        </TraceCollapsible>
      </Trace>
    </Section>
  );
}

/** Queue: the agent's todo list, split into what is left and what is done. */
function QueueSection() {
  const [done, setDone] = useState<string[]>(["read"]);
  const steps = [
    { id: "read", title: "Read the chat panel", description: "components/ChatPanel.tsx, the message list and its composer." },
    { id: "wire", title: "Wrap the thread in the scroller", description: "One item per message, the person's turn as the anchor." },
    { id: "verify", title: "Run the checks", description: "pnpm run check:changed, then the build." },
  ];
  return (
    <Section title="Queue" hint="The agent's todo list: open steps above the line, done ones below.">
      <ItemGroup>
        {steps.map((step, index) => {
          const complete = done.includes(step.id);
          return (
            <div key={step.id}>
              {index === 2 ? <ItemSeparator /> : null}
              <Item variant="outline" size="sm">
                <ItemMedia variant="icon">
                  {complete ? <CircleCheckIcon className="text-ok" /> : <CircleDashedIcon />}
                </ItemMedia>
                <ItemContent>
                  <ItemTitle className={complete ? "text-ink-3 line-through" : undefined}>
                    {step.title}
                  </ItemTitle>
                  <ItemDescription className="text-[12px]">{step.description}</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() =>
                      setDone((current) =>
                        current.includes(step.id)
                          ? current.filter((id) => id !== step.id)
                          : [...current, step.id]
                      )
                    }
                  >
                    {complete ? "Reopen" : "Mark done"}
                  </Button>
                </ItemActions>
              </Item>
            </div>
          );
        })}
      </ItemGroup>
    </Section>
  );
}

/** Attachment: a file the person put in the composer, and its upload state. */
function AttachmentSection() {
  const [files, setFiles] = useState([
    { id: "a", name: "planner.ts", detail: "packages/worker · 42 KB" },
    { id: "b", name: "check-changed.mjs", detail: "scripts · 8 KB" },
  ]);
  return (
    <Section title="Attachment" hint="The files the person attached, each removable before it is sent.">
      <AttachmentGroup>
        {files.map((file) => (
          <Attachment key={file.id} size="sm" state="done">
            <AttachmentMedia>
              <FileTextIcon />
            </AttachmentMedia>
            <AttachmentContent>
              <AttachmentTitle>{file.name}</AttachmentTitle>
              <AttachmentDescription>{file.detail}</AttachmentDescription>
            </AttachmentContent>
            <AttachmentActions>
              <AttachmentAction
                aria-label={`Remove ${file.name}`}
                onClick={() => setFiles((current) => current.filter((entry) => entry.id !== file.id))}
              >
                <XIcon />
              </AttachmentAction>
            </AttachmentActions>
          </Attachment>
        ))}
      </AttachmentGroup>
      {files.length === 0 ? (
        <p className="text-[12.5px] text-ink-3">No files attached.</p>
      ) : null}
    </Section>
  );
}

/** Context: how much of the context window the conversation has used. */
function ContextSection() {
  const [used, setUsed] = useState(46);
  return (
    <Section title="Context" hint="How much of the context window the conversation has used.">
      <Progress value={used}>
        <ProgressLabel className="text-[12.5px] text-ink-2">Context window</ProgressLabel>
        <ProgressValue className="text-[12px] text-ink-3" />
      </Progress>
      <div className="mt-3 flex items-center gap-2">
        <Button variant="outline" size="xs" onClick={() => setUsed((value) => Math.max(0, value - 10))}>
          Fewer tokens
        </Button>
        <Button variant="outline" size="xs" onClick={() => setUsed((value) => Math.min(100, value + 10))}>
          More tokens
        </Button>
      </div>
    </Section>
  );
}

/** Inline citation: a source that opens on hover, next to the sentence it backs. */
function CitationSection() {
  return (
    <Section title="Inline citation" hint="A source in the sentence that opens on hover.">
      <p className="text-[13.5px] leading-relaxed text-ink-2">
        The theme provider is already in the layout,{" "}
        <HoverCard>
          <HoverCardTrigger
            render={
              <button
                type="button"
                className="rounded-sm font-mono text-[12.5px] text-ink-2 underline decoration-line-strong underline-offset-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-ink/30"
              />
            }
          >
            app/layout.tsx:12
          </HoverCardTrigger>
          <HoverCardContent className="bg-panel text-ink ring-line">
            <p className="text-[12px] leading-relaxed text-ink-2">
              <span className="font-mono text-ink">ThemeProvider</span> wraps the app and reads the
              theme from the appearance settings, so a toggle only has to write them.
            </p>
          </HoverCardContent>
        </HoverCard>{" "}
        so the toggle only has to write the setting.
      </p>
    </Section>
  );
}

/** Marker: a divider the thread uses for a day, and a line for one event. */
function MarkerSection() {
  return (
    <Section title="Marker" hint="A day divider, and a one-line event between two turns.">
      <div className="flex flex-col gap-3">
        <Marker variant="separator">
          <MarkerContent className="text-[11.5px] text-ink-3">Yesterday</MarkerContent>
        </Marker>
        <Marker variant="border">
          <MarkerIcon>
            <GitCommitIcon className="size-3.5" />
          </MarkerIcon>
          <MarkerContent className="text-[12.5px] text-ink-2">
            Commit 4f2c1a9 · add the message scroller
          </MarkerContent>
        </Marker>
      </div>
    </Section>
  );
}

/** Model selector: the two menus a turn can open, as a plain dropdown here. */
function MenuSection() {
  const [picked, setPicked] = useState("");
  return (
    <Section title="Menu" hint="The dropdown a turn uses to pick a model or an action.">
      <div className="flex items-center gap-3">
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<Button variant="outline" size="sm" aria-label="Turn actions" />}
          >
            <MoreHorizontalIcon />
            Actions
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-48">
            <DropdownMenuItem onClick={() => setPicked("Copied the reply")}>Copy reply</DropdownMenuItem>
            <DropdownMenuItem onClick={() => setPicked("Opened the diff")}>Open the diff</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={() => setPicked("Stopped the run")}>
              Stop the run
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <span className="text-[12.5px] text-ink-3">{picked || "Nothing picked yet."}</span>
      </div>
    </Section>
  );
}

/**
 * AI Elements: the agent-UI pieces from the shadcn docs, in this app's theme.
 * A reference page, not a screen: each section is one element, so the shape of
 * a thread, a tool call, a plan and a citation can be seen before a real screen
 * is rebuilt on them.
 */
export default function AiElementsPage() {
  return (
    <AppShell>
      <PageHeader
        eyebrow="Design"
        title="AI Elements"
        meta={
          <p className="text-[13.5px] text-ink-2">
            The agent-interface patterns from the shadcn docs, composed from{" "}
            <span className="font-mono text-[12.5px]">components/ui</span> in this app&rsquo;s theme.
          </p>
        }
      />
      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <ChatSection />
        <MessageSection />
        <ReasoningSection />
        <ToolSection />
        <QueueSection />
        <AttachmentSection />
        <ContextSection />
        <CitationSection />
        <MarkerSection />
        <MenuSection />
      </div>
    </AppShell>
  );
}
