import { Children, isValidElement, useMemo, type ClipboardEvent, type ReactNode } from "react";
import { Streamdown } from "streamdown";
import { code } from "@streamdown/code";
import { math } from "@streamdown/math";
import { mermaid } from "@streamdown/mermaid";
import { cjk } from "@streamdown/cjk";
import "katex/dist/katex.min.css";
import "streamdown/styles.css";
import { useToast } from "../Toasts";
import { NEUTRAL_MENTION_COLOR, ROLE_COLORS, roleKeyForMention, roleLabel } from "@/lib/agentRoles";
import { maskSecrets as maskSecretsIn, unmaskText } from "@/lib/secretMask";
import { stripToolCallText } from "@/api/functions/lib/chat/toolCallText";

/**
 * `@Role` mentions (from the user, or the CTO handing off to "@QA",
 * "@Frontend", …). A mention starts after whitespace/start/"(" and must not
 * continue into a path (`@src/app.tsx`) or file name (`@page.tsx`).
 */
const MENTION_RE = /(^|[\s(])@([A-Za-z][\w-]*)(?![\w-]|[./][\w])/g;

/**
 * Wrap mentions in bold markers so the markdown renderer hands them to the
 * `strong` override below, which draws them as chips. Fenced code blocks and
 * inline code are left untouched so code samples keep their `@decorators`.
 */
function markMentions(content: string): string {
  return content
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/g)
    .map((part, index) => (index % 2 === 1 ? part : part.replace(MENTION_RE, "$1**@$2**")))
    .join("");
}

function textOf(children: ReactNode): string {
  return Children.toArray(children)
    .map((child) => (typeof child === "string" || typeof child === "number" ? String(child) : isValidElement(child) ? textOf((child.props as { children?: ReactNode }).children) : ""))
    .join("");
}

function Strong({ children, className }: { children?: ReactNode; className?: string }) {
  const text = textOf(children).trim();
  if (/^@[A-Za-z][\w-]*$/.test(text)) {
    const roleKey = roleKeyForMention(text);
    const color = roleKey ? ROLE_COLORS[roleKey] : NEUTRAL_MENTION_COLOR;
    return (
      <span
        data-mention={roleKey ?? text.slice(1).toLowerCase()}
        className={`rounded px-1 font-medium ${color}`}
      >
        {text}
      </span>
    );
  }
  return <span className={`font-semibold ${className ?? ""}`} data-streamdown="strong">{children}</span>;
}

const COMPONENTS = { strong: Strong };

/** The same `@Role` chip as the chat renderer, for non-markdown surfaces. */
export function RoleMention({ role }: { role: string | null | undefined }) {
  const label = roleLabel(role);
  const roleKey = roleKeyForMention(label);
  if (!roleKey || !role) return <span>{label}</span>;
  return (
    <span data-mention={roleKey} className={`rounded px-1 font-medium ${ROLE_COLORS[roleKey]}`}>
      @{label}
    </span>
  );
}

export default function MessageText({
  content,
  isAnimating = false,
  size = "md",
  maskSecrets = false,
}: {
  content: string;
  isAnimating?: boolean;
  /** md: chat body (15px); sm: dense contexts like the task thread (14px). */
  size?: "md" | "sm";
  /**
   * User messages: show pasted API keys as `sk-abcde*****`. Display only;
   * copying a selection puts the real text back on the clipboard.
   */
  maskSecrets?: boolean;
}) {
  const toast = useToast();
  const masked = useMemo(() => (maskSecrets ? maskSecretsIn(content ?? "", { markdown: true }) : null), [maskSecrets, content]);
  const masks = masked?.masks ?? [];
  // A reply stored before the storage guard (storedAgentReply) may still hold a
  // tool call: it is never the body of a bubble, whatever wrote the row.
  const visible = useMemo(() => stripToolCallText(masked ? masked.text : (content ?? "")), [masked, content]);
  // Make agent routing explicit in the transcript without changing the
  // persisted message text or mention semantics used by the worker.
  const highlighted = markMentions(visible);
  const onCopy = (event: ClipboardEvent<HTMLDivElement>) => {
    const selected = window.getSelection()?.toString() ?? "";
    if (!selected) return;
    event.preventDefault();
    event.clipboardData.setData("text/plain", unmaskText(selected, masks));
  };
  return (
    <div
      onCopy={masks.length > 0 ? onCopy : undefined}
      className={`max-w-3xl space-y-2 text-current ${size === "md" ? "text-[15px] leading-[1.6]" : "text-[14px] leading-[1.55]"}`}
    >
      <div className="markdown-body">
        <Streamdown
          mode={isAnimating ? "streaming" : "static"}
          plugins={{ code, math, mermaid, cjk }}
          components={COMPONENTS}
          isAnimating={isAnimating}
          animated={{ animation: "blurIn", duration: 200, easing: "ease-out" }}
          dir="auto"
          codeBlockMaxHeight={320}
          tableMaxHeight={280}
          controls={{
            code: {
              // A code block's copy button would copy the masked key; with a
              // key on screen, copy the selection or use "Copy text" instead.
              copy: masks.length > 0 ? false : {
                onCopy: () => toast("success", "Copied to clipboard"),
                onError: (error) => toast("error", "Copy failed", error.message),
              },
            },
          }}
        >
          {highlighted}
        </Streamdown>
      </div>
    </div>
  );
}
