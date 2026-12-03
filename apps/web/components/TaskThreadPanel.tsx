import { useEffect, useMemo, useRef, useState } from "react";
import { useConvex, useMutation, useQuery } from "convex/react";
import { motion } from "framer-motion";
import { api } from "../../api/functions/_generated/api";
import MessageText from "./chat/MessageText";
import { roleLabel } from "@/lib/agentRoles";
import { failureKindLabel, latestFailureKind } from "@/lib/failureKind";
import ApprovalCard from "./ApprovalCard";
import TaskThreadHeader from "./TaskThreadHeader";
import { InspectorSurface } from "./ui/inspector";
import { StatusTag } from "./ui/status-tag";
import InitialAvatar from "./InitialAvatar";
import ChatCard from "./chat/cards/ChatCard";
import ActivityGroupRow from "./chat/ActivityGroupRow";
import { CardSurfaceProvider } from "./chat/cards/CardContext";
import { groupActivity, groupByIndex, type ActivityGroup } from "@/lib/activityGroups";
import ReviewSnippet from "./chat/cards/ReviewSnippet";
import ConfirmDialog, { type ConfirmRequest } from "./ConfirmDialog";
import TaskHoldNotice from "./TaskHoldNotice";
import TaskQuestionCard from "./TaskQuestionCard";
import ThreadFlow from "./thread/ThreadFlow";
import TaskLeftoversCard from "./thread/TaskLeftoversCard";
import { canReplyTo, roleLabelForName, systemLineText, threadBlockOf } from "@/lib/systemLine";
import { canRetryTask } from "@/lib/taskStatus";
import { useToast } from "./Toasts";
import { useSequencedEvents } from "@/lib/useSequencedEvents";
import { Skeleton } from "@/app/WorkspaceContext";
import { AtSign, Check, ChevronLeft, Loader2 as SendLoader, Paperclip, Reply, RotateCcw, SendHorizontal, X } from "lucide-react";
import { QuoteBar, QuotedSnippet, quoteOf, type ChatQuote } from "./chat/QuoteBlock";
import { clockTime } from "@/lib/format";
import { refusalCopy } from "@/lib/taskInput";
import { useMessageHistory } from "@/lib/useMessageHistory";
import { projectMembers } from "@/lib/projectMembers";
import { reviewRequired as reviewPassRequired } from "@/api/functions/lib/threadLifecycle";
import { useDraftMentions } from "./chat/useDraftMentions";
import HistoryBar from "./chat/HistoryBar";
import { qaRowsLast } from "@/lib/threadStageOrder";

const errorText = (err: unknown) => (err instanceof Error ? err.message : "Please try again.");
const timeOf = (ms?: number) => (ms ? clockTime(ms) : "");

export default function TaskThreadPanel({
  taskId,
  collapsed,
  panelWidth,
  panelMaxWidth,
  bare = false,
  onPanelWidthChange,
  onToggle,
  onClose,
}: {
  taskId: string | null;
  collapsed: boolean;
  panelWidth: number;
  panelMaxWidth: number;
  /** No surface of its own: it fills the main area, or the panel's Thread tab. */
  bare?: boolean;
  onPanelWidthChange: (width: number) => void;
  onToggle: () => void;
  onClose: () => void;
}) {
  // ── Every hook runs on every render, before any early return (Rules of
  // Hooks). Returning before these crashed the panel when `collapsed` or
  // `taskId` changed on the same instance.
  const toast = useToast();

  const task = useQuery(api.tasks.get, taskId ? { taskId: taskId as any } : "skip");
  // legacy: direct threads removed 2026-11-12; an old one is shown read-only, none of the reads below.
  const isLegacyDirect = (task as any)?.mode === "direct";
  const taskExists = Boolean(task) && !isLegacyDirect;
  const project = useQuery(api.projects.get, task?.projectId ? { projectId: task.projectId } : "skip");
  const liveMessages = useQuery(api.messages.listByTask, taskExists ? { taskId: taskId as any } : "skip");
  // Item 7: a failed task's precise reason (failureKind on its terminal event); read only once it failed.
  const endedEvents = useQuery(api.taskEvents.listByTask, taskExists && (task as any)?.status === "failed" ? { taskId: taskId as any } : "skip");
  // D12: older pages behind the newest window, and the turn outline.
  const { rows: messages, history } = useMessageHistory(taskExists && taskId ? { kind: "task", taskId } : null, liveMessages);
  // Canonical event stream (plan 016): the UI reads this instead of the raw
  // worker/provider vocabulary.
  // Newest window, merged by sequence; a reconnect gap replays or re-snapshots.
  const runtime = useConvex();
  const agentEventsWindow = useQuery(api.orchestration.listAgentEvents, taskExists ? { taskId: taskId as any } : "skip");
  const agentEvents = useSequencedEvents(taskExists ? taskId : null, agentEventsWindow as any[] | undefined, (afterSequence) =>
    runtime.query(api.orchestration.agentEventsSince, { taskId: taskId as any, afterSequence }) as any
  );
  const fileChanges = useQuery(api.fileChanges.listByTask, taskExists ? { taskId: taskId as any } : "skip");
  const agents = useQuery(api.agents.list, {});
  // The project's team: "@" in this thread addresses one of them (registry
  // roles), so the mention inserts the role label and the send carries its id.
  const teamAgents = useMemo(
    () => projectMembers((agents ?? []) as any[], (project as any)?.agentIds as string[] | undefined),
    [agents, project]
  );
  const execution = useQuery(api.executionView.getForTask, taskExists ? { taskId: taskId as any } : "skip");

  const sendThreadMessage = useMutation(api.messages.insertThreadMessage);
  const retryTask = useMutation(api.tasks.retry);
  const cancelTask = useMutation(api.tasks.cancel);
  const answerQuestion = useMutation(api.tasks.answerQuestion);
  const steerTask = useMutation(api.tasks.steerTask);
  const approve = useMutation(api.approvals.approve);
  const reject = useMutation(api.approvals.reject);
  const hold = useMutation(api.approvals.hold);
  const respondCommand = useMutation(api.commandApprovals.respond);
  const [retrying, setRetrying] = useState(false);
  const [steering, setSteering] = useState(false);
  const [reply, setReply] = useState("");
  // "@Frontend" / "@QA" in this thread: the addressed teammate answers here.
  // File contents are not attached from the thread composer (undefined list).
  const mentions = useDraftMentions(reply, setReply, project, undefined, teamAgents as any);
  // Why the input guard refused the last steer/answer (quiet inline line).
  const [refusal, setRefusal] = useState<string | null>(null);
  // Thread "Reply": the message the next reply quotes.
  const [quote, setQuote] = useState<ChatQuote | null>(null);
  // Activity runs the user opened or closed (lib/activityGroups).
  const [groupOpen, setGroupOpen] = useState<Record<string, boolean>>({});
  useEffect(() => {
    setQuote(null);
    setGroupOpen({});
  }, [taskId]);
  const [flashId, setFlashId] = useState<string | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (flashTimer.current) clearTimeout(flashTimer.current);
  }, []);
  const startReply = (m: any) => {
    setQuote(quoteOf(m, agents as any));
    requestAnimationFrame(() => replyRef.current?.focus());
  };
  const jumpTo = (messageId: string) => {
    const el = document.getElementById(`thread-message-${messageId}`);
    if (!el) {
      toast("info", "That message is not shown in this thread.");
      return;
    }
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    setFlashId(messageId);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlashId(null), 1600);
  };
  // An outline jump lands once its page renders.
  const pendingJump = history.pendingJump;
  useEffect(() => {
    if (!pendingJump || !document.getElementById(`thread-message-${pendingJump}`)) return;
    history.clearJump();
    jumpTo(pendingJump);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- jumpTo and history are fresh each render; the trigger is the target and the rows
  }, [pendingJump, messages]);
  const [sendingReply, setSendingReply] = useState(false);
  const [confirmReq, setConfirmReq] = useState<(ConfirmRequest & { onOk: () => void }) | null>(null);
  const [expandedMessageId, setExpandedMessageId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const replyRef = useRef<HTMLTextAreaElement>(null);

  // Escape closes the full-screen sheet on phones.
  useEffect(() => {
    if (!bare) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !confirmReq) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [bare, onClose, confirmReq]);

  // ── Early returns (after all hooks) ────────────────────────────────────
  if (!taskId) return null;

  if (collapsed && !bare) {
    return (
      <motion.aside
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0, transition: { duration: 0.15 } }}
        transition={{ duration: 0.2, ease: "easeOut" }}
        className="flex h-full w-11 shrink-0 items-start justify-center border-l border-line bg-panel pt-4"
      >
        <button
          type="button"
          onClick={onToggle}
          title="Expand task thread"
          aria-label="Expand task thread"
          className="rounded-lg p-1.5 text-ink-3 outline-none hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-ink/30"
        >
          <ChevronLeft size={17} />
        </button>
      </motion.aside>
    );
  }

  const surface = bare ? "sheet" : "docked";
  const header = (extra: { needsYou?: boolean; reviewRequired?: boolean }) => (
    <TaskThreadHeader
      task={task}
      projectName={(project as any)?.name}
      bare={bare}
      width={panelWidth}
      maxWidth={panelMaxWidth}
      onWidthChange={onPanelWidthChange}
      onClose={onClose}
      {...extra}
    />
  );

  // Loading / deleted states (previously both read "Queued" forever).
  if (task === undefined || task === null) {
    return (
      <InspectorSurface variant={surface} width={panelWidth} maxWidth={panelMaxWidth} onWidthChange={onPanelWidthChange} resizeLabel="Resize task thread">
        {header({})}
        {task === undefined ? (
          <div className="space-y-3 p-4" role="status" aria-label="Loading task">
            <Skeleton className="h-4 w-3/5" />
            <Skeleton className="h-3 w-4/5" />
            <Skeleton className="h-3 w-2/5" />
          </div>
        ) : (
          <p className="p-5 text-[14px] text-ink-2">This task was deleted or is no longer available.</p>
        )}
      </InspectorSurface>
    );
  }

  if (isLegacyDirect) {
    return (
      <InspectorSurface variant={surface} width={panelWidth} maxWidth={panelMaxWidth} onWidthChange={onPanelWidthChange} resizeLabel="Resize task thread">
        {header({})}
        <p className="p-5 text-[14px] text-ink-2">This was a direct thread. Direct threads were removed, so it is read-only.</p>
      </InspectorSurface>
    );
  }

  // ponytail: Checklist (QA/verification results) only renders when
  // tool.completed events exist (verification is disabled in dev).
  const checks = (agentEvents ?? []).filter((e: any) => e.type === "tool.completed");
  const taskStatus = (task as any).status as string;
  const busy = sendingReply || steering;

  // Every reply lands in the thread (so the user sees it went through); a
  // running task is also steered, a waiting one is answered.
  const submit = async () => {
    const text = reply.trim();
    if (!text || busy) return;
    // A queued task takes the steer when the worker picks it up; a paused
    // one after Resume (plan 022).
    const steer = taskStatus === "running" || taskStatus === "queued" || taskStatus === "paused";
    const answer = taskStatus === "waiting_input";
    if (steer) setSteering(true);
    else setSendingReply(true);
    setRefusal(null);
    try {
      if (answer || steer) {
        const res = answer
          ? await answerQuestion({ taskId: task._id as any, answer: text, question: (task as any).pendingQuestion })
          : await steerTask({ taskId: task._id as any, instruction: text });
        // Refused by the input guard: say why under the composer and keep
        // the text, instead of a toast or a thread message that never landed.
        if (!res.applied) {
          setRefusal(refusalCopy(res.reason));
          return;
        }
      }
      await sendThreadMessage({
        projectId: task.projectId,
        taskId: task._id,
        content: text,
        ...(quote ? { quotedMessageId: quote.messageId as any } : {}),
        // A mentioned teammate answers in this thread (the chat lane, scoped
        // by this message's taskId); the CTO still plans any real work.
        ...(mentions.mentionedIds.length ? { addressedAgentIds: mentions.mentionedIds as any } : {}),
      });
      setReply("");
      mentions.clearMentions();
      setQuote(null);
      if (steer) toast("success", taskStatus === "paused" ? "Saved — the agent reads it after you resume" : "Sent to the running agent");
    } catch (err) {
      toast("error", answer ? "Couldn't send answer" : steer ? "Couldn't steer the task" : "Couldn't send reply", errorText(err));
    } finally {
      setSteering(false);
      setSendingReply(false);
    }
  };
  const submitAnswer = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    setSendingReply(true);
    setRefusal(null);
    try {
      const res = await answerQuestion({ taskId: task._id as any, answer: trimmed, question: (task as any).pendingQuestion });
      if (!res.applied) {
        setRefusal(refusalCopy(res.reason));
        return;
      }
      await sendThreadMessage({ projectId: task.projectId, taskId: task._id, content: trimmed });
      setReply("");
    } catch (err) {
      toast("error", "Couldn't send answer", errorText(err));
    } finally {
      setSendingReply(false);
    }
  };
  const attachFile = async (file: File) => {
    if (file.size > 200_000) {
      toast("error", "File too large", "Attach text files up to 200 KB.");
      return;
    }
    const text = await file.text();
    if (text.includes("\u0000")) {
      toast("error", "Only text files can be attached", file.name);
      return;
    }
    const ext = file.name.split(".").pop() ?? "";
    setReply((r) => `${r}${r ? "\n\n" : ""}\`${file.name}\`:\n\`\`\`${ext}\n${text.trimEnd()}\n\`\`\`\n`);
  };
  const doRetry = async () => {
    setRetrying(true);
    try {
      await retryTask({ taskId: task._id as any });
      toast("success", "Task re-queued");
    } catch (err) {
      toast("error", "Couldn't retry task", errorText(err));
    } finally {
      setRetrying(false);
    }
  };
  const askCancel = () =>
    setConfirmReq({
      title: "Cancel this task?",
      message: "The task stops and is marked as cancelled. Cancelled tasks are final.",
      confirmLabel: "Cancel task",
      icon: "stop",
      onOk: () => {
        void cancelTask({ taskId: task._id as any })
          .then(() => setConfirmReq(null))
          .catch((err) => {
            setConfirmReq(null);
            toast("error", "Couldn't cancel task", errorText(err));
          });
      },
    });

  const pendingApprovals = ((execution as any)?.approvals ?? []).filter((a: any) => a.status === "pending");
  const approvedByHuman = ((execution as any)?.approvals ?? []).some((a: any) => a.status === "approved");
  const agentById = (id: string | undefined) => ((agents as any) ?? []).find((a: any) => a._id === id);
  // O4: the pinned block holds the final report (as the Response Owner), review notes and CTO
  // architecture decisions; everything else is a reply. System lines render as status rows.
  const responseOwner = (task as any).responseOwner as string | undefined;
  const blockOf = (m: any) => threadBlockOf(m, agentById(m.agentId)?.role, responseOwner);
  const ctoMessages = (messages ?? []).filter((m: any) => blockOf(m) !== null);
  // Delegation handoff rows (`@Reviewer <reasoning>`, written by the worker
  // for agent-to-agent addressing) are not replies; the handoff is recorded
  // via `recordDelegation`.
  const isDelegationHandoff = (m: any) => m.authorType === "agent" && typeof m.content === "string" && /^@[\w-]+\s/.test(m.content);
  // Agent replies plus the user's own replies/steers, so the user can see
  // that what they sent went through.
  // The task's own command (first user message) is the thread's subject,
  // not a reply.
  const commandMessageId = (messages ?? []).find((m: any) => m.authorType === "user")?._id;
  const threadReplies = (messages ?? []).filter(
    (m: any) =>
      (m.authorType === "agent" && !ctoMessages.includes(m) && !isDelegationHandoff(m)) ||
      (m.authorType === "user" && m._id !== commandMessageId),
  );
  // The timeline reads as turns, not as a record dump: a speaker is named once
  // per run, a run of activity cards (changed files, checks, QA) folds behind
  // one summary line, and a row with nothing to show is left out. A collapsed
  // run keeps its summary; the newest run starts open so its result is visible.
  const activityGroups = groupActivity(threadReplies, {
    // One task, one thread: every run here belongs to the same block.
    sameBlock: () => true,
    // The speaker header above the run already names the agent.
    agentLabel: () => undefined,
  });
  const groupOf = groupByIndex(activityGroups);
  const latestGroupId = activityGroups.length > 0 ? activityGroups[activityGroups.length - 1].id : null;
  const replyEntries: Array<{
    message: any;
    speaker: string;
    qa: boolean;
    showSpeaker: boolean;
    group: ActivityGroup | null;
    open: boolean;
    /** How many times in a row the same agent said exactly this. */
    repeat: number;
  }> = [];
  let lastSpeaker: string | null = null;
  threadReplies.forEach((m: any, index: number) => {
    if (systemLineText(m, (name) => roleLabelForName(agents as any[], name)) !== null) return;
    const isUser = m.authorType === "user";
    const qa = !isUser && String(agentById(m.agentId)?.role ?? "").toLowerCase() === "qa";
    const group = groupOf.get(index) ?? null;
    const open = group
      ? groupOpen[group.id] ?? (group.expandedByDefault || group.id === latestGroupId)
      : true;
    // A collapsed run shows its summary line and hides the items behind it.
    if (group && !open && index !== group.start) return;
    const hasBody =
      Boolean(m.content?.trim()) ||
      Boolean(m.card) ||
      Boolean(m.quotedMessageId) ||
      Boolean(group) ||
      // The last QA row carries the checks list even when it says nothing.
      (checks.length > 0 && qa);
    // Nothing said, nothing attached: worker residue, not a turn.
    if (!hasBody) return;
    const text = (m.content ?? "").trim();
    const previous = replyEntries[replyEntries.length - 1];
    // The same agent saying exactly the same thing again is one entry with a
    // count, not the same paragraph three times ("No file changes needed").
    const sameReport =
      previous !== undefined &&
      !previous.showSpeaker &&
      !previous.group &&
      !previous.message.card &&
      !previous.message.quotedMessageId &&
      !m.card &&
      !m.quotedMessageId &&
      text.length > 0 &&
      text === String(previous.message.content ?? "").trim();
    if (sameReport) {
      previous.repeat += 1;
      return;
    }
    const speaker = isUser ? "user" : `agent:${String(m.agentId ?? "")}`;
    replyEntries.push({
      message: m,
      speaker,
      qa,
      showSpeaker: speaker !== lastSpeaker,
      group: group && index === group.start ? group : null,
      open,
      repeat: 1,
    });
    lastSpeaker = speaker;
  });
  const replies = qaRowsLast(replyEntries);
  const lastQaReplyId = replies.reduce<string | null>((last, entry) => (entry.qa ? String(entry.message._id) : last), null);
  const replyCount = replies.length;
  const needsYou = taskStatus === "needs_approval" || taskStatus === "waiting_input" || pendingApprovals.length > 0;
  const placeholder =
    taskStatus === "waiting_input"
      ? "Answer to continue the task"
      : taskStatus === "running"
        ? "Steer the running task"
        : taskStatus === "paused"
          ? "Steer the paused task (read after Resume)"
          : "Reply to the thread";
  /** Hover Reply on a thread message (text messages only). */
  const replyButton = (m: any) =>
    canReplyTo(m) ? (
      <button
        type="button"
        aria-label="Reply"
        title="Reply"
        onClick={() => startReply(m)}
        className="absolute right-0 top-0 flex h-7 w-7 items-center justify-center rounded-md text-ink-3 opacity-0 outline-none transition hover:bg-hover hover:text-ink focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ink/30 group-hover:opacity-100 [@media(hover:none)]:hidden"
      >
        <Reply size={15} />
      </button>
    ) : null;
  const rowClass = (m: any) =>
    `group relative flex gap-2 rounded-xl transition-colors duration-700 ${flashId === String(m._id) ? "bg-hover" : ""}`;
  const quoteFor = (m: any) => {
    if (!m.quotedMessageId) return null;
    const quoted = (messages ?? []).find((q: any) => q._id === m.quotedMessageId);
    return <QuotedSnippet quote={quoted ? quoteOf(quoted, agents as any) : null} onJump={jumpTo} />;
  };

  const checksList = checks.length > 0 ? (
    <ul className="mt-2.5 space-y-2">
      {Array.from(new Map(checks.map((event: any) => [event.payload?.label, event])).values()).map((event: any) => {
        const passed = event.payload?.status === "passed" || event.payload?.status === "clean";
        const failed = event.payload?.status === "failed";
        return (
          <li key={event._id} className="flex items-center gap-2.5 text-[14px]">
            {passed ? (
              <Check size={15} className="shrink-0 text-ok" aria-hidden="true" />
            ) : failed ? (
              <X size={15} className="shrink-0 text-danger" aria-hidden="true" />
            ) : event.payload?.status === "blocked" ? (
              <X size={15} className="shrink-0 text-warn" aria-hidden="true" />
            ) : (
              <span className="w-[15px] shrink-0 text-center text-ink-3" aria-hidden="true">—</span>
            )}
            <span className="min-w-0 flex-1 truncate text-ink">{event.payload?.label ?? "Check"}</span>
            <span className="shrink-0 text-[13px] text-ink-3">
              {passed ? "clean" : failed ? "failed" : event.payload?.status === "blocked" ? "blocked" : "not run"}
            </span>
          </li>
        );
      })}
    </ul>
  ) : null;

  const nameRow = (role: string | undefined, at: number, tag?: string) => (
    <p className="flex items-center gap-2 text-[15px] font-semibold text-ink">
      {roleLabel(role)}
      {tag && <StatusTag className="font-normal">{tag}</StatusTag>}
      <span className="text-[13px] font-normal text-ink-3">{timeOf(at)}</span>
    </p>
  );

  return (
    <InspectorSurface variant={surface} width={panelWidth} maxWidth={panelMaxWidth} onWidthChange={onPanelWidthChange} resizeLabel="Resize task thread">
      <ConfirmDialog request={confirmReq} onCancel={() => setConfirmReq(null)} onConfirm={() => confirmReq?.onOk()} />
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0, transition: { duration: 0.15 } }}
        transition={{ duration: 0.2, ease: "easeOut" }}
        className="flex h-full min-h-0 flex-col overflow-hidden"
      >
        {header({ needsYou, reviewRequired: reviewPassRequired((execution as any)?.subtasks) })}
        <div className="shell-scroll h-0 min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-5">
          {(taskStatus === "failed" || taskStatus === "rejected" || taskStatus === "cancelled" || taskStatus === "blocked") && (
            <div
              className={
                taskStatus === "cancelled" || taskStatus === "blocked"
                  ? "rounded-card border border-line bg-hover p-3.5 text-[14px] text-ink-2"
                  : "rounded-card border border-danger/40 bg-panel p-3.5 text-[14px] text-danger"
              }
            >
              <p className="font-medium">
                {taskStatus === "rejected"
                  ? "Task rejected"
                  : taskStatus === "cancelled"
                    ? "Task cancelled"
                    : taskStatus === "blocked"
                      ? "Task blocked"
                      : "Task failed"}
                {taskStatus === "failed" && latestFailureKind(endedEvents as any[]) ? ` (${failureKindLabel(latestFailureKind(endedEvents as any[]))})` : ""}
                {(taskStatus === "blocked"
                  ? (task as any).blockedReason ?? (task as any).errorMessage
                  : (task as any).errorMessage)
                  ? `: ${taskStatus === "blocked" ? (task as any).blockedReason ?? (task as any).errorMessage : (task as any).errorMessage}`
                  : ""}
              </p>
              {canRetryTask(taskStatus) && (
                <button
                  type="button"
                  disabled={retrying}
                  onClick={() => void doRetry()}
                  className="mt-2.5 flex items-center gap-1.5 rounded-lg bg-ink px-3 py-1.5 text-[13px] font-medium text-canvas hover:bg-ink/85 disabled:opacity-50"
                >
                  <RotateCcw size={14} className={retrying ? "animate-spin" : ""} /> Retry task
                </button>
              )}
            </div>
          )}
          <TaskHoldNotice task={task as any} />
          {pendingApprovals.map((a: any) => (
            <ApprovalCard
              key={a._id}
              approval={a}
              taskTitle={(task as any).title}
              onApprove={(approvalId) => approve({ approvalId: approvalId as any })}
              onReject={(approvalId) => reject({ approvalId: approvalId as any })}
              onHold={(approvalId) => hold({ approvalId: approvalId as any })}
              onRespond={(approvalId, decision) => respondCommand({ approvalId: approvalId as any, decision })}
            />
          ))}
          <TaskQuestionCard task={task as any} busy={sendingReply} onAnswer={(answer) => void submitAnswer(answer)} onCancel={askCancel} />
          {/* The thread's flow: instruction, decision, agents, execution,
              verification, your approval, completed — derived from this task's
              own rows, so a stage never reads done before the work did. */}
          <ThreadFlow
            status={taskStatus}
            hasRequest={(messages ?? []).some((m: any) => m.authorType === "user")}
            assignedCount={((task as any).assignedAgentIds ?? []).length}
            subtasks={(execution as any)?.subtasks ?? []}
            approvals={(execution as any)?.approvals ?? []}
          />
          {/* What the task's own records say it never finished: a proposed file,
              a push, a pull request, an approval, a child task. */}
          <TaskLeftoversCard taskId={taskId} skip={!taskExists} />
          {ctoMessages.map((m: any, index: number) => {
            const msgAgent = agentById(m.agentId);
            const isLastCto = index === ctoMessages.length - 1;
            const block = blockOf(m);
            const isReview = block !== "decision" && !m.card;
            const messageId = String(m._id);
            const isLongMessage = (m.content?.trim().length ?? 0) > 320;
            const isExpanded = expandedMessageId === messageId;
            return (
              <div key={m._id} id={`thread-message-${m._id}`} className={rowClass(m)}>
                {replyButton(m)}
                <InitialAvatar agent avatarParams={msgAgent?.avatarParams} name={roleLabel(msgAgent?.role)} size={30} />
                <div className="min-w-0 flex-1">
                  {nameRow(msgAgent?.role ?? (block === "report" ? responseOwner : undefined), m._creationTime, m.card ? undefined : block ?? undefined)}
                  {m.content?.trim() ? (
                    <>
                      <div className={`relative ${isLongMessage && !isExpanded ? "max-h-36 overflow-hidden" : ""}`}>
                        <MessageText content={m.content} size="sm" />
                        {isLongMessage && !isExpanded && (
                          <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-canvas to-transparent" />
                        )}
                      </div>
                      {isLongMessage && (
                        <button
                          type="button"
                          onClick={() => setExpandedMessageId(isExpanded ? null : messageId)}
                          aria-expanded={isExpanded}
                          className="mt-1 text-[12px] font-medium text-ink-3 underline-offset-2 hover:text-ink hover:underline"
                        >
                          {isExpanded ? "Show less" : "Show more"}
                        </button>
                      )}
                    </>
                  ) : null}
                  {m.card && (
                    <div className="mt-2.5">
                      <CardSurfaceProvider value={{ surface: "task-thread" }}>
                        <ChatCard card={m.card} />
                      </CardSurfaceProvider>
                    </div>
                  )}
                  {/* The latest review note carries the run's diff snippet; the full diff is one click away. */}
                  {isLastCto && isReview && fileChanges && fileChanges.length > 0 && (
                    <ReviewSnippet
                      files={fileChanges as any}
                      approved={approvedByHuman}
                      completed={(agentEvents ?? []).some((e: any) => e.type === "agent.completed")}
                    />
                  )}
                </div>
              </div>
            );
          })}
          {replyCount > 0 && (
            <div className="flex items-center gap-3 text-[13px] text-ink-3">
              <span>
                {replyCount} {replyCount === 1 ? "reply" : "replies"}
              </span>
              <span className="h-px flex-1 bg-line" />
            </div>
          )}
          <HistoryBar history={history} />
          {replies.map(({ message: m, showSpeaker, group, open, repeat }) => {
            const isUser = m.authorType === "user";
            const msgAgent = isUser ? null : agentById(m.agentId);
            return (
              <div key={m._id} id={`thread-message-${m._id}`} className={rowClass(m)}>
                {replyButton(m)}
                {showSpeaker ? (
                  <InitialAvatar agent={!isUser} avatarParams={isUser ? undefined : msgAgent?.avatarParams} name={isUser ? "You" : roleLabel(msgAgent?.role)} size={30} />
                ) : (
                  // Same speaker as the row above: keep the avatar column, not the name.
                  <span aria-hidden="true" className="w-[30px] shrink-0" />
                )}
                <div className="min-w-0 flex-1">
                  {showSpeaker &&
                    (isUser ? (
                      <p className="flex items-center gap-2 text-[15px] font-semibold text-ink">
                        You <span className="text-[13px] font-normal text-ink-3">{timeOf(m._creationTime)}</span>
                      </p>
                    ) : (
                      nameRow(msgAgent?.role, m._creationTime)
                    ))}
                  {group && (
                    <ActivityGroupRow
                      group={group}
                      open={open}
                      onToggle={() => setGroupOpen((prev) => ({ ...prev, [group.id]: !open }))}
                      className={showSpeaker ? "mt-1" : ""}
                    />
                  )}
                  {/* A collapsed run keeps only its summary line. */}
                  {group && !open ? null : (
                    <>
                      {quoteFor(m)}
                      {m.content?.trim() ? <MessageText content={m.content} size="sm" maskSecrets={isUser} /> : null}
                      {m.card && (
                        <div className="mt-2.5">
                          <CardSurfaceProvider value={{ surface: "task-thread" }}>
                            <ChatCard card={m.card} />
                          </CardSurfaceProvider>
                        </div>
                      )}
                      {String(m._id) === lastQaReplyId && checksList}
                      {repeat > 1 && (
                        <p className="mt-1 text-[12px] text-ink-3">Repeated {repeat} times</p>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })}
          {checks.length > 0 && lastQaReplyId === null && (
            <section>
              <div className="flex items-center gap-3 text-[13px] text-ink-3">
                <span>Checks</span>
                <span className="h-px flex-1 bg-line" />
              </div>
              {checksList}
            </section>
          )}
        </div>

        <form
          className="shrink-0 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-2"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className="rounded-2xl border border-line-strong bg-panel transition focus-within:border-ink/30 focus-within:ring-4 focus-within:ring-ink/30">
            {quote && <QuoteBar quote={quote} onCancel={() => setQuote(null)} />}
            {mentions.agentResults.length > 0 && (
              <div role="listbox" aria-label="Mention a teammate" className="flex flex-wrap gap-1 border-b border-line px-2 py-1.5">
                {mentions.agentResults.slice(0, 8).map((agent) => (
                  <button
                    key={agent._id}
                    type="button"
                    role="option"
                    aria-selected="false"
                    onClick={() => mentions.insertAgent(agent)}
                    className="rounded-field bg-hover px-2 py-1 text-[12.5px] font-medium text-ink outline-none hover:bg-line focus-visible:ring-2 focus-visible:ring-ink/30"
                  >
                    @{roleLabel(agent.role)}
                  </button>
                ))}
              </div>
            )}
            <textarea
              ref={replyRef}
              value={reply}
              onChange={(event) => {
                mentions.handleInput(event.target.value);
                if (refusal) setRefusal(null);
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                if (event.key === "Escape" && quote) {
                  event.preventDefault();
                  event.stopPropagation();
                  setQuote(null);
                  return;
                }
                if (event.key === "Enter" && !event.shiftKey) {
                  const touch = window.matchMedia?.("(hover: none) and (pointer: coarse)").matches;
                  if (touch) return;
                  event.preventDefault();
                  void submit();
                }
              }}
              rows={2}
              aria-label={placeholder}
              placeholder={placeholder}
              className="block w-full resize-none bg-transparent px-4 pb-1 pt-3.5 text-base leading-6 text-ink outline-none placeholder:text-ink-3 sm:text-[15px]"
            />
            <div className="flex items-center gap-1 px-2 pb-2">
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                aria-label="Attach a text file"
                title="Attach a text file"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-3 outline-none hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-ink/30"
              >
                <Paperclip size={16} />
              </button>
              <input
                ref={fileRef}
                type="file"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) void attachFile(file);
                }}
              />
              <button
                type="button"
                onClick={() => {
                  setReply((r) => `${r}${r && !/\s$/.test(r) ? " " : ""}@`);
                  requestAnimationFrame(() => replyRef.current?.focus());
                }}
                aria-label="Mention a teammate"
                title="Mention"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-3 outline-none hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-ink/30"
              >
                <AtSign size={16} />
              </button>
              <button
                type="submit"
                disabled={busy || !reply.trim()}
                aria-label={taskStatus === "waiting_input" ? "Send answer" : taskStatus === "running" ? "Steer task" : "Send reply"}
                className="ml-auto flex h-9 w-9 items-center justify-center rounded-xl bg-ink text-canvas shadow-sm outline-none transition hover:bg-ink/85 focus-visible:ring-2 focus-visible:ring-ink/30 focus-visible:ring-offset-2 focus-visible:ring-offset-panel disabled:cursor-not-allowed disabled:opacity-40"
              >
                {busy ? <SendLoader size={15} className="animate-spin" /> : <SendHorizontal size={16} />}
              </button>
            </div>
          </div>
          {refusal && (
            <p role="status" className="px-2 pt-1.5 text-[12.5px] text-ink-3">
              {refusal}
            </p>
          )}
        </form>
      </motion.div>
    </InspectorSurface>
  );
}
