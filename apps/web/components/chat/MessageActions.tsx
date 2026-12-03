
import { useEffect, useRef, useState } from "react";
import { useMutation } from "convex/react";
import { Brain, Check, Copy, MoreHorizontal, PanelRightOpen, Pencil, Pin, PinOff, Plus, Reply, ShieldCheck } from "lucide-react";
import { api } from "../../../api/functions/_generated/api";
import { useToast } from "../Toasts";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";

/** Per-message controls of the chat timeline (split out of MessageList.tsx). */

/** A Create task offer that already became a task: a link to it, never a second button. */
export function TaskCreatedLink({ taskId, title, onOpen }: { taskId: string; title?: string; onOpen: (taskId: string) => void }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(taskId)}
      title={title ? `Open “${title}”` : "Open the task"}
      className="mt-2 inline-flex max-w-full items-center gap-1.5 rounded-lg px-1 py-0.5 text-[13px] text-ink-3 transition hover:text-ink"
    >
      <Check size={13} aria-hidden="true" />
      <span>Task created</span>
      <span aria-hidden="true">·</span>
      <span className="truncate text-ink underline-offset-2 hover:underline">{title && title !== "task" ? title : "Open task"}</span>
    </button>
  );
}

export function CreateTaskButton({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      disabled={busy}
      onClick={onClick}
      className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-line bg-panel px-2.5 py-1 text-[13px] font-medium text-ink transition hover:bg-hover disabled:opacity-50"
    >
      <Plus size={13} /> {busy ? "Creating…" : "Create task"}
    </button>
  );
}

/** Hover ⋯ (or long-press on touch) menu for one message: pin, copy, remember, open thread. */
export function MessageActions({
  pinned,
  messageId,
  content,
  taskId,
  onTogglePin,
  onOpenTask,
  onReply,
  onEditDraft,
  onSecondOpinion,
  personal = false,
  inline = false,
}: {
  inline?: boolean;
  /** Personal chat message: Remember saves to the agent's memory (plan 039 D7). */
  personal?: boolean;
  onReply?: () => void;
  /** Put this message's text back into the composer as a new turn (plan 043). */
  onEditDraft?: () => void;
  /** Agent replies only: ask the Reviewer for a second opinion. */
  onSecondOpinion?: () => void;
  pinned: boolean;
  messageId?: string;
  content: string;
  taskId?: string;
  onTogglePin: () => void;
  onOpenTask: (taskId: string) => void;
}) {
  const toast = useToast();
  const rememberMessage = useMutation(api.memories.rememberMessage);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Long-press anywhere on the row opens the menu on touch screens.
  useEffect(() => {
    const row = ref.current?.closest<HTMLElement>(".group");
    if (!row) return;
    const cancel = () => {
      if (pressTimer.current) clearTimeout(pressTimer.current);
      pressTimer.current = null;
    };
    const start = (e: TouchEvent) => {
      if ((e.target as HTMLElement).closest("button, a, input, textarea")) return;
      cancel();
      pressTimer.current = setTimeout(() => setOpen(true), 480);
    };
    row.addEventListener("touchstart", start, { passive: true });
    row.addEventListener("touchmove", cancel, { passive: true });
    row.addEventListener("touchend", cancel);
    return () => {
      cancel();
      row.removeEventListener("touchstart", start);
      row.removeEventListener("touchmove", cancel);
      row.removeEventListener("touchend", cancel);
    };
  }, []);

  const item = "flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[14px] text-ink focus:bg-hover focus:text-ink";
  const hoverBtn = `flex h-7 w-7 items-center justify-center rounded-md border border-transparent text-ink-3 outline-none transition hover:border-line hover:bg-panel hover:text-ink focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ink/30 ${open ? "opacity-100" : "opacity-0 group-hover:opacity-100"} [@media(hover:none)]:hidden`;
  return (
    <div ref={ref} className={`flex items-center gap-0.5 ${inline ? "relative shrink-0 self-center" : "absolute right-0 top-0"}`}>
      {onReply && (
        <button type="button" aria-label="Reply" title="Reply" onClick={onReply} className={hoverBtn}>
          <Reply size={15} />
        </button>
      )}
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger
          render={<button type="button" aria-label="Message actions" className={hoverBtn} />}
        >
          <MoreHorizontal size={16} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" sideOffset={4} className="w-48 rounded-xl border border-line bg-panel p-1 shadow-pop">
          <DropdownMenuItem className={item} onClick={() => { setOpen(false); onTogglePin(); }}>
            {pinned ? <PinOff size={15} className="text-ink-3" /> : <Pin size={15} className="text-ink-3" />}
            {pinned ? "Unpin message" : "Pin message"}
          </DropdownMenuItem>
          <DropdownMenuItem
            className={item}
            onClick={() => {
              setOpen(false);
              void navigator.clipboard?.writeText(content).then(
                () => toast("success", "Copied to clipboard"),
                () => toast("error", "Copy failed"),
              );
            }}
          >
            <Copy size={15} className="text-ink-3" /> Copy text
          </DropdownMenuItem>
          {onReply && (
            <DropdownMenuItem className={item} onClick={() => { setOpen(false); onReply(); }}>
              <Reply size={15} className="text-ink-3" /> Reply
            </DropdownMenuItem>
          )}
          {onEditDraft && (
            <DropdownMenuItem className={item} onClick={() => { setOpen(false); onEditDraft(); }}>
              <Pencil size={15} className="text-ink-3" /> Edit prompt
            </DropdownMenuItem>
          )}
          {messageId && content?.trim() && (
            <DropdownMenuItem
              className={item}
              onClick={() => {
                setOpen(false);
                // Saved as a pinned project memory: the project's agents get it
                // in their next prompt. Editable on /memory.
                rememberMessage({ messageId: messageId as never }).then(
                  (r) => toast("success", r.created ? "Remembered" : "Already remembered", personal ? "Pinned to this agent's memory" : "Pinned to this project's memory"),
                  (err) => toast("error", "Couldn't remember", err instanceof Error ? err.message : undefined),
                );
              }}
            >
              <Brain size={15} className="text-ink-3" /> Remember
            </DropdownMenuItem>
          )}
          {onSecondOpinion && (
            <DropdownMenuItem className={item} onClick={() => { setOpen(false); onSecondOpinion(); }}>
              <ShieldCheck size={15} className="text-ink-3" /> Second opinion
            </DropdownMenuItem>
          )}
          {taskId && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem className={item} onClick={() => { setOpen(false); onOpenTask(taskId); }}>
                <PanelRightOpen size={15} className="text-ink-3" /> Open task thread
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
