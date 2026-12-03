import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../../api/functions/_generated/api";
import { AnimatePresence, motion } from "framer-motion";
import { Archive, ArchiveRestore, ChevronDown, Plus, Search, Trash2 } from "lucide-react";
import { LIFECYCLE_LABEL, type ThreadLifecycle } from "@/api/functions/lib/threadLifecycle";
import { clockTime, isSameDay, shortDate } from "@/lib/format";
import { useRouter } from "@/lib/spaRouter";
import { threadGroupRows } from "@/lib/threadGroups";
import { threadPath } from "@/lib/threadTree";
import { threadDeleteRequest } from "@/lib/threadRemovalCopy";
import { useUiPref } from "@/lib/uiPrefs";
import ConfirmDialog, { type ConfirmRequest } from "@/components/ConfirmDialog";
import { useToast } from "@/components/Toasts";

/** One `threads.list` row (the derived thread index, never the task row). */
export type ThreadRow = {
  id: string;
  kind: "task" | "conversation" | "team";
  taskId: string | null;
  conversationId: string | null;
  title: string;
  status: string;
  lifecycle: ThreadLifecycle;
  needsYou: boolean;
  unread: boolean;
  lastActivityAt: number;
  archived: boolean;
};

export type ThreadRef = { taskId: string | null; conversationId: string | null };

/** "just now" / "14:05" / "Nov 28" — the list's last activity. */
function activityLabel(at: number, now: number): string {
  if (!Number.isFinite(at) || at <= 0) return "";
  if (now - at < 60_000) return "just now";
  if (isSameDay(at, now)) return clockTime(at);
  return shortDate(at);
}

/** The tone a lifecycle word takes in the row's second line. */
const TONE: Partial<Record<ThreadLifecycle, string>> = {
  waiting_for_user: "text-warn",
  held: "text-warn",
  failed: "text-danger",
  completed: "text-ok",
};

/**
 * Projects whose thread index this tab has healed. The list sits in the
 * navigation column of every page, so healing per mount would repeat the same
 * bounded walk on every navigation.
 */
const healedProjects = new Set<string>();

/** A list's collapse control: the chevron beside a heading that hides its rows. */
function GroupToggle({
  open,
  controls,
  label,
  onToggle,
}: {
  open: boolean;
  controls: string;
  label: string;
  onToggle: () => void;
}) {
  const text = open ? `Collapse ${label}` : `Expand ${label}`;
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      aria-controls={controls}
      aria-label={text}
      title={text}
      className="-ml-1 flex h-5 w-5 shrink-0 items-center justify-center rounded text-ink-3 outline-none transition hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-ink/30"
    >
      <ChevronDown size={13} aria-hidden="true" className={`transition-transform ${open ? "" : "-rotate-90"}`} />
    </button>
  );
}

/**
 * The project's conversations, in the navigation column: one collapsible list
 * under one search, all of it from `threads.list` (newest activity first, and
 * search and archived filtering are the backend's, one rule not two).
 *
 * A task's thread is not a chat row, so this column does not list one: the work
 * a task did is read on the project's task board (`/project/:projectId/tasks`),
 * where the task keeps its own place instead of growing a second, task-shaped
 * list beside the conversations.
 *
 * The column shows this list on every page of a project: the workspace passes
 * `onSelect` (its own selection, and it writes the address), every other page
 * leaves it out and the list opens the row's own URL itself.
 */
export default function ThreadList({
  projectId,
  selected = null,
  onSelect,
  onRemoved,
  composeRequested = false,
  onNavigate,
}: {
  projectId: string;
  /** The thread the workspace has open, so its row reads as selected. */
  selected?: ThreadRef | null;
  /** The workspace's own selection; without it the list navigates to the row. */
  onSelect?: (thread: ThreadRef) => void;
  /** The thread the user deleted: the workspace must stop showing it. */
  onRemoved?: (thread: ThreadRef) => void;
  /** `?compose=1` (⌘K "New thread"): start one thread as the workspace opens. */
  composeRequested?: boolean;
  /** A drawer closes after a row is picked. */
  onNavigate?: () => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const [query, setQuery] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [removing, setRemoving] = useState<{ row: ThreadRow; request: ConfirmRequest } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  // The list opens by default and stays as the user left it, so collapsing it
  // does not come back on the next page.
  const [listOpen, setListOpen] = useUiPref("threadListOpen");
  const createThread = useMutation(api.threads.create);
  const archiveThread = useMutation(api.threads.archive);
  const removeThread = useMutation(api.threads.remove);
  const syncIndex = useMutation(api.threads.syncIndex);
  const threads = useQuery(api.threads.list, {
    projectId: projectId as never,
    ...(query.trim() ? { search: query.trim() } : {}),
    includeArchived: showArchived,
  }) as ThreadRow[] | undefined;

  // Tasks and conversations written before the thread index existed have no
  // thread row, and an older sync could leave a task's row beside its
  // conversation's row. Heal through the same writer, once per project in this
  // tab: the list now opens on every page of the project, so a heal per mount
  // would repeat the walk on every navigation.
  useEffect(() => {
    if (threads === undefined || healedProjects.has(projectId)) return;
    healedProjects.add(projectId);
    void syncIndex({ projectId: projectId as never }).catch(() => {
      /* the list stays as it is; nothing to report */
    });
  }, [threads, projectId, syncIndex]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  // Newest activity first, as `threads.list` returns them, and the project's
  // conversations only, so the row that moved last is the row at the top.
  const rows = useMemo(() => threadGroupRows(threads ?? [], "threads"), [threads]);

  // Where a row opens. The workspace hands its own `onSelect` (state plus the
  // address); on every other page the list writes that same address, so a row
  // picked on the inbox opens its thread instead of doing nothing.
  const openThread = (thread: ThreadRef) => {
    if (onSelect) onSelect(thread);
    else router.push(threadPath(projectId, thread));
    onNavigate?.();
  };

  const start = async () => {
    setCreating(true);
    try {
      const { conversationId } = await createThread({ projectId: projectId as never });
      openThread({ taskId: null, conversationId: String(conversationId) });
    } catch (err) {
      toast("error", "Couldn't start a thread", err instanceof Error ? err.message : undefined);
    } finally {
      setCreating(false);
    }
  };

  // A ⌘K "New thread" opened this workspace: start one thread, once.
  const started = useRef(false);
  useEffect(() => {
    if (!composeRequested || started.current) return;
    started.current = true;
    void start();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one shot per workspace open
  }, [composeRequested]);

  const setArchived = async (row: ThreadRow, archived: boolean) => {
    try {
      await archiveThread({
        projectId: projectId as never,
        ...(row.taskId ? { taskId: row.taskId as never } : { conversationId: row.conversationId as never }),
        archived,
      });
    } catch (err) {
      toast("error", archived ? "Couldn't archive the thread" : "Couldn't unarchive the thread", err instanceof Error ? err.message : undefined);
    }
  };

  const isSelected = (row: ThreadRow) =>
    Boolean(selected) && (selected?.taskId ?? null) === row.taskId && (selected?.conversationId ?? null) === row.conversationId;

  /** Deleting is permanent, so it always asks first (ConfirmDialog). */
  const askRemove = (row: ThreadRow) => {
    setRemoving({ row, request: threadDeleteRequest(row) });
  };

  const confirmRemove = async () => {
    const target = removing;
    if (!target) return;
    setDeleting(true);
    try {
      await removeThread({
        projectId: projectId as never,
        ...(target.row.taskId
          ? { taskId: target.row.taskId as never }
          : { conversationId: target.row.conversationId as never }),
      });
      onRemoved?.({ taskId: target.row.taskId, conversationId: target.row.conversationId });
      toast("success", "Thread deleted");
    } catch (err) {
      toast("error", "Couldn't delete the thread", err instanceof Error ? err.message : undefined);
    } finally {
      setDeleting(false);
      setRemoving(null);
    }
  };

  // One row of the conversation list. Rows arrive with a short stagger, keep
  // their place through a reorder (the list is newest activity first, so a row
  // that gets work done moves) and leave sideways.
  const rowItem = (row: ThreadRow, index: number) => (
    <motion.li
      key={String(row.id)}
      layout
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, x: -6 }}
      transition={{ duration: 0.16, delay: Math.min(index * 0.02, 0.12) }}
      className="group relative"
    >
      <button
        type="button"
        onClick={() => openThread({ taskId: row.taskId, conversationId: row.conversationId })}
        aria-current={isSelected(row) ? "true" : undefined}
        className={`flex w-full min-w-0 flex-col gap-0.5 rounded-card py-1.5 pl-2 pr-14 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-brand/40 ${
          isSelected(row) ? "bg-hover text-ink" : "text-ink-2 hover:bg-hover hover:text-ink"
        } ${row.archived ? "opacity-70" : ""}`}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          {row.unread && <span aria-label="Unread" className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand" />}
          <span className="min-w-0 flex-1 truncate text-[13px] font-medium leading-tight">{row.title}</span>
        </span>
        <span className="flex min-w-0 items-center gap-1.5 pl-0 text-[11px] leading-none text-ink-3">
          <span className={`shrink-0 font-medium ${TONE[row.lifecycle] ?? ""}`}>{LIFECYCLE_LABEL[row.lifecycle]}</span>
          <span aria-hidden="true">·</span>
          <span className="truncate">{activityLabel(row.lastActivityAt, now)}</span>
        </span>
      </button>
      <span className="absolute right-1 top-1.5 flex items-center gap-0.5 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
        <button
          type="button"
          onClick={() => askRemove(row)}
          aria-label={`Delete ${row.title}`}
          title="Delete"
          className="flex h-6 w-6 items-center justify-center rounded-md text-ink-3 outline-none transition hover:bg-panel hover:text-danger focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-danger/40"
        >
          <Trash2 size={13} />
        </button>
        <button
          type="button"
          onClick={() => void setArchived(row, !row.archived)}
          aria-label={row.archived ? `Unarchive ${row.title}` : `Archive ${row.title}`}
          title={row.archived ? "Unarchive" : "Archive"}
          className="flex h-6 w-6 items-center justify-center rounded-md text-ink-3 outline-none transition hover:bg-panel hover:text-ink focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ink/30"
        >
          {row.archived ? <ArchiveRestore size={13} /> : <Archive size={13} />}
        </button>
      </span>
    </motion.li>
  );

  return (
    <section aria-label="Threads" className="flex flex-col gap-1.5">
      <div className="flex items-center gap-1.5">
        <GroupToggle open={listOpen} controls="thread-rows" label="the thread list" onToggle={() => setListOpen(!listOpen)} />
        <h2
          id="thread-list-heading"
          className="min-w-0 flex-1 truncate text-[11px] font-semibold uppercase tracking-wide text-ink-3"
        >
          Threads
          {rows.length > 0 && <span className="ml-1 font-normal tabular-nums">({rows.length})</span>}
        </h2>
        <button
          type="button"
          onClick={() => setShowArchived((on) => !on)}
          aria-pressed={showArchived}
          title={showArchived ? "Hide archived threads" : "Show archived threads"}
          className="rounded-field px-1 py-0.5 text-[11px] font-medium text-ink-3 outline-none hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-ink/30"
        >
          {showArchived ? "Hide archived" : "Archived"}
        </button>
        <button
          type="button"
          onClick={() => void start()}
          disabled={creating}
          aria-label="New thread"
          title="New thread"
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-field text-ink-3 outline-none transition hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-ink/30 disabled:opacity-50"
        >
          <Plus size={15} />
        </button>
      </div>
      {listOpen && (
        <>
          <div className="relative">
            <Search size={13} aria-hidden="true" className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-ink-3" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search threads"
              aria-label="Search threads"
              className="h-8 w-full rounded-field border border-line bg-panel-2 pl-7 pr-2 text-[12.5px] text-ink outline-none placeholder:text-ink-3 focus:border-brand/50 focus-visible:ring-2 focus-visible:ring-brand/40"
            />
          </div>
          {threads === undefined ? (
            <p role="status" aria-live="polite" className="px-1 py-1.5 text-[12px] text-ink-3">
              Loading threads…
            </p>
          ) : rows.length === 0 ? (
            <p className="px-1 py-1.5 text-[12px] text-ink-3">
              {query.trim() ? "No thread matches that search." : "No chats yet. Start a thread or ask for work."}
            </p>
          ) : (
            <ul id="thread-rows" aria-labelledby="thread-list-heading" className="flex flex-col gap-px">
              <AnimatePresence>{rows.map((row, index) => rowItem(row, index))}</AnimatePresence>
            </ul>
          )}
        </>
      )}
      <ConfirmDialog
        request={removing?.request ?? null}
        pending={deleting}
        onCancel={() => setRemoving(null)}
        onConfirm={() => void confirmRemove()}
      />
    </section>
  );
}
