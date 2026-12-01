
import { motion } from "framer-motion";
import { Pin } from "lucide-react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useMemo, useRef, useState, type MutableRefObject, type RefObject } from "react";
import { parseOptions } from "@/lib/options";
import { agentName, roleLabel } from "@/lib/agentRoles";
import { isOfferUsed, offersCreateTask } from "@/lib/taskOffer";
import ApprovalCard from "../ApprovalCard";
import QaPanel from "../QaPanel";
import InitialAvatar from "../InitialAvatar";
import { ReasoningLine } from "../ui/trace";
import MessageText from "./MessageText";
import OptionCards from "./OptionCards";
import ActivityTimeline, { hasActivityTimeline } from "./ActivityTimeline";
import ChatCard from "./cards/ChatCard";
import { CardSurfaceProvider } from "./cards/CardContext";
import { qaStatusLine } from "./cards/QaCard";
import { SectionLoading } from "@/app/WorkspaceContext";
import { groupActivity, groupByIndex } from "@/lib/activityGroups";
import ActivityGroupRow from "./ActivityGroupRow";
import { useToast } from "../Toasts";
import { NEUTRAL_MENTION_COLOR, ROLE_COLORS, roleKeyForMention } from "@/lib/agentRoles";
import type { AgentLike } from "@/lib/agentIdentity";
import { QuotedSnippet, quoteOf } from "./QuoteBlock";
import { ChatOpinionLine, useChatOpinions, useRequestMessageOpinion } from "../review/Reviewer";
import ContextDrawer from "../context/ContextDrawer";
import ReplyInterrupted, { ReplyCutOff, ReplyStopped } from "./ReplyInterrupted";
import { CheckedFilesLine, checkedFilesLabel, messageKindOf } from "./messageKinds";
import SystemLineRow from "./SystemLineRow";
import { isRoutingStatus, roleLabelForName, systemLineText } from "@/lib/systemLine";
import HistoryBar from "./HistoryBar";
import ChatEmptyState from "./ChatEmptyState";
import { CreateTaskButton, MessageActions, TaskCreatedLink } from "./MessageActions";
import type { MessageHistory } from "@/lib/useMessageHistory";

const hasHandoff = (m: any) => Array.isArray(m?.handoff) && m.handoff.length > 0;

/** iOS-style tail at the bubble edge facing the other participant. The
 *  path's wide end sits inside the bubble; `className` supplies the fill. */
function BubbleTail({ side, className }: { side: "start" | "end"; className: string }) {
  const path =
    side === "end"
      ? "M0 12C5.5 12 10 7.5 10 1.5C10 0.8 9.3 0.3 8.6 0.7C4.2 2.6 1.2 6.2 0 12Z"
      : "M10 12C4.5 12 0 7.5 0 1.5C0 0.8 0.7 0.3 1.4 0.7C5.8 2.6 8.8 6.2 10 12Z";
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 10 12"
      width="10"
      height="12"
      className={`pointer-events-none absolute bottom-0 ${side === "end" ? "-right-[9px]" : "-left-[9px]"} ${className}`}
    >
      <path d={path} fill="currentColor" />
    </svg>
  );
}

/** `@Role <instruction>`, rendered like a normal chat line with an inline mention. */
function HandoffLine({ handoff }: { handoff: Array<{ role: string; instruction: string }> }) {
  if (!Array.isArray(handoff) || handoff.length === 0) return null;
  return (
    <div className="mb-2 space-y-1 text-[15px] leading-[1.6] text-ink">
      {handoff.map((entry, index) => {
        const key = roleKeyForMention(entry.role);
        return (
          <p key={`${entry.role}-${index}`} className="min-w-0 break-words">
            <span className={`rounded px-1 font-medium ${key ? ROLE_COLORS[key] : NEUTRAL_MENTION_COLOR}`}>@{roleLabel(entry.role)}</span>{" "}
            {entry.instruction}
          </p>
        );
      })}
    </div>
  );
}

/** Speaker name (the agent's own name) with its role as an @mention-coloured chip. */
function SpeakerName({ agent }: { agent?: AgentLike | null }) {
  const role = roleLabel(agent?.role);
  const key = roleKeyForMention(role);
  return (
    <>
      <p className="font-medium text-ink-2">{agentName(agent ?? {})}</p>
      {agent?.role ? (
        <span
          title={`Role: ${role}`}
          className={`shrink-0 rounded px-1 text-[11.5px] font-medium ${key ? ROLE_COLORS[key] : NEUTRAL_MENTION_COLOR}`}
        >
          {role}
        </span>
      ) : null}
    </>
  );
}

/** References the reply cites that no repo check in it showed: one quiet line, never hidden. */
const UNVERIFIED_SHOWN = 6;

function unverifiedRefsLabel(refs: string[]): string {
  const shown = refs.slice(0, UNVERIFIED_SHOWN).join(", ");
  const more = refs.length - UNVERIFIED_SHOWN;
  return `Unverified: ${shown}${more > 0 ? ` +${more} more` : ""}`;
}

function UnverifiedRefsLine({ refs }: { refs: string[] }) {
  return (
    <p
      className="mt-0.5 max-w-3xl truncate pl-1 text-[12px] text-ink-3"
      title={`Not seen in any repo check for this reply:\n${refs.join("\n")}`}
    >
      {unverifiedRefsLabel(refs)}
    </p>
  );
}

/** Below this many timeline items the plain list is cheaper than the
 *  virtualizer bookkeeping; above it, only the visible window renders. */
const VIRTUALIZE_THRESHOLD = 40;

type Props = {
  timeline: any[];
  firstNewIndex: number;
  agents: any[];
  tasks?: any[];
  subtasksOf: Map<string, any[]>;
  pendingItems: any[];
  projectEvents?: any[];
  projectApprovalMode: "ask" | "auto";
  /** Messages query still loading: show a skeleton, not "No messages yet". */
  loading?: boolean;
  /** Keep grouped tool/activity updates in task threads instead of project chat. */
  showActivityGroups?: boolean;
  chatSending: boolean;
  conversationTyping: boolean;
  /** Agent expected to answer the pending user message (ghost bubble). */
  typingAgent?: any;
  scrollRef?: RefObject<HTMLDivElement | null>;
  /** Filled with a function that scrolls a message into view (works for
   *  virtualized rows that are not in the DOM). Returns false if absent. */
  scrollToMessageRef?: MutableRefObject<((messageId: string) => boolean) | null>;
  onSelectTask: (taskId: string) => void;
  approve: (approvalId: string) => unknown;
  reject: (approvalId: string) => unknown;
  hold: (approvalId: string) => unknown;
  /** Command approvals: Allow / Always allow / Deny (same rows as the composer tray). */
  respond?: (approvalId: string, decision: "allow" | "always" | "always_exact" | "deny") => unknown;
  togglePin: (messageId: string, pinned: boolean) => void;
  onPickProposal: (choice: string) => void;
  /** Turns an agent's recommendation into a task (button under it). */
  onCreateTaskFrom?: (messageId: string) => Promise<unknown>;
  /** "Reply": quote this message in the composer. */
  onReply?: (message: any) => void;
  /** "Edit prompt": put a user message back into the composer as a new turn. */
  onEditDraft?: (message: any) => void;
  formatTime: (createdAt: number) => string;
  taskTitle: (taskId: string) => string;
  blockKey: (m: any) => string;
  /** D12: "Load earlier" and the turn outline for a long thread. */
  history?: MessageHistory;
};

export default function MessageList(props: Props) {
  const {
    timeline, firstNewIndex, agents, tasks = [], subtasksOf, pendingItems, projectEvents = [],
    projectApprovalMode, loading = false, showActivityGroups = true, chatSending,
    conversationTyping, typingAgent, scrollRef, scrollToMessageRef,
  onSelectTask, approve, reject, hold, respond, togglePin, onPickProposal, onCreateTaskFrom, onReply, onEditDraft, formatTime, taskTitle, blockKey, history,
} = props;

  const listRef = useRef<HTMLDivElement>(null);
  // Reviewer second opinions on chat replies (one subscription per chat).
  const chatProjectId = (timeline.find((m: any) => m.projectId) as any)?.projectId as string | undefined;
  const opinions = useChatOpinions(chatProjectId);
  const requestOpinion = useRequestMessageOpinion();
  // Context Inspector drawer for one agent reply (its LLM calls).
  const [inspectId, setInspectId] = useState<string | null>(null);
  // A reply is live while the action streams it. The age cap keeps a row
  // from an action that died mid-stream from animating forever.
  const isLive = (m: any) =>
    m.authorType === "agent" && m.streaming === true && !m.interrupted && Date.now() - m._creationTime < 180_000;
  // Durable replies: user messages whose dead reply already shows its own
  // "Reply interrupted" line on the agent bubble (so it is not shown twice).
  const interruptedFor = useMemo(() => {
    const ids = new Set<string>();
    for (const m of timeline) if (m.authorType === "agent" && m.interrupted && m.replyToMessageId) ids.add(String(m.replyToMessageId));
    return ids;
  }, [timeline]);
  // Stop: user messages whose stopped reply shows "Stopped" on its own bubble.
  const stoppedFor = useMemo(
    () => new Set(timeline.filter((m: any) => m.authorType === "agent" && m.stopped && m.replyToMessageId).map((m: any) => String(m.replyToMessageId))),
    [timeline],
  );

  // The newest teammate reply offers "Create task" when it answers an option
  // pick or carries a server-stored offer.
  const [taskState, setTaskState] = useState<Record<string, "busy" | "done">>({});
  const suggestTaskId = (() => {
    if (!onCreateTaskFrom) return null;
    for (let i = timeline.length - 1; i >= 0; i--) {
      const m = timeline[i];
      if (m.authorType === "user") return null;
      if (m.authorType !== "agent" || m.card || !m.content?.trim() || m.taskId || systemLineText(m, (name) => roleLabelForName(agents, name))) continue;
      if (isLive(m)) return null;
      let prevUser: any = null;
      for (let j = i - 1; j >= 0; j--) if (timeline[j].authorType === "user") { prevUser = timeline[j]; break; }
      const afterPick = /^i choose\b/i.test(prevUser?.content?.trim() ?? "");
      // The server-stored offer (the addressed or routed owner) shows the button; the reply's
      // wording alone only counts on pre-O3 CTO rows, never on a teammate merely saying "create task".
      const role = String((agents as any[])?.find((a: any) => a._id === m.agentId)?.role ?? "").toLowerCase();
      if (role !== "cto" && !m.taskOffer) continue;
      if (isOfferUsed(m.taskOffer)) return null;
      return afterPick || offersCreateTask(m) ? String(m._id) : null;
    }
    return null;
  })();
  // Plan 019: what the cards need from this surface.
  const cardSurface = useMemo(
    () => ({
      agents,
      tasks,
      subtasksOf,
      pendingApprovals: pendingItems,
      approvalMode: projectApprovalMode,
      onOpenTask: onSelectTask,
      surface: "project-chat" as const,
    }),
    [agents, tasks, subtasksOf, pendingItems, projectApprovalMode, onSelectTask]
  );
  // Tasks whose QA reports as a card: the older event-derived QA panel
  // would show the same checks twice.
  const tasksWithQaCard = useMemo(
    () => new Set(timeline.filter((m: any) => m.card?.kind === "qa" && m.taskId).map((m: any) => String(m.taskId))),
    [timeline]
  );
  // "QA is checking <url> at 375 px": the newest QA card still running.
  const liveQa = useMemo(() => {
    for (let i = timeline.length - 1; i >= 0; i -= 1) {
      const m = timeline[i];
      if (m?.card?.kind === "qa") return qaStatusLine(m.card.data);
    }
    return null;
  }, [timeline]);
  // Compact activity log: consecutive activity cards from one agent in the
  // same block collapse into one summary row (lib/activityGroups).
  const activityGroups = useMemo(
    () =>
      groupByIndex(
        groupActivity(timeline, {
          sameBlock: (a, b) => blockKey(a) === blockKey(b),
          agentLabel: (agentId) => {
            const agent = (agents as any[])?.find((a: any) => a._id === agentId);
            return agent ? roleLabel(agent.role) : undefined;
          },
        })
      ),
    [timeline, agents, blockKey]
  );
  const [groupOpen, setGroupOpen] = useState<Record<string, boolean>>({});
  const virtualized = timeline.length >= VIRTUALIZE_THRESHOLD;
  const virtualizer = useVirtualizer({
    count: virtualized ? timeline.length : 0,
    getScrollElement: () => scrollRef?.current ?? null,
    estimateSize: () => 160,
    overscan: 8,
    // The list sits below error banners and padding inside the scroll
    // container; without the margin the visible range is off by that much.
    scrollMargin: listRef.current?.offsetTop ?? 0,
    getItemKey: (index) => blockKey(timeline[index]) + String(index),
  });

  const toast = useToast();
  // The message a jump landed on gets a brief highlight.
  const [flashId, setFlashId] = useState<string | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (flashTimer.current && clearTimeout(flashTimer.current)), []);
  const scrollToMessage = (messageId: string) => {
    const index = timeline.findIndex((m: any) => m._id === messageId);
    if (index < 0) return false;
    if (virtualized) {
      virtualizer.scrollToIndex(index, { align: "center" });
      // Re-run once rows are measured so the target lands centred.
      requestAnimationFrame(() => virtualizer.scrollToIndex(index, { align: "center" }));
    } else {
      document.getElementById(`message-${messageId}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    setFlashId(messageId);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlashId(null), 1600);
    return true;
  };
  const scrollToMessageLatest = useRef(scrollToMessage);
  scrollToMessageLatest.current = scrollToMessage;
  const jumpToQuoted = (messageId: string) => {
    if (!scrollToMessageLatest.current(messageId)) toast("info", "That message is no longer in the loaded chat history.");
  };

  useEffect(() => {
    if (!scrollToMessageRef) return;
    scrollToMessageRef.current = (messageId: string) => scrollToMessageLatest.current(messageId);
    return () => {
      if (scrollToMessageRef) scrollToMessageRef.current = null;
    };
  }, [scrollToMessageRef]);
  // An outline jump lands once its page is in the timeline.
  useEffect(() => {
    if (history?.pendingJump && scrollToMessageLatest.current(history.pendingJump)) history.clearJump();
  }, [history, timeline]);

  // One voice: the speaker label shows only when the speaker changes.
  const speakerOf = (m: any) => (m?.authorType === "agent" && systemLineText(m, (name) => roleLabelForName(agents, name)) === null ? `agent:${m.agentId ?? ""}` : m ? `${m.authorType}` : "");
  const timelinePositions = new Map(timeline.map((item: any, itemIndex: number) => [String(item._id), itemIndex]));
  const renderItem = (m: any, index: number, animate: boolean) => {
    // QA and verification cards belong to the task thread; ChatCard renders
    // nothing for them in project chat, which would leave an empty agent row.
    if (m?.card?.kind === "qa" || m?.card?.kind === "verification") return null;
    const previous = timeline[index - 1];
    const key = blockKey(m);
    const prevKey = previous ? blockKey(previous) : null;
    // Divider marks the start of a task block (at the user's message
    // that spawned it), not a transition back to plain conversation.
    const boundary = key !== prevKey && key !== "conversation";
    const systemText = systemLineText(m, (name) => roleLabelForName(agents, name));
    // Empty agent rows are streaming/residue artifacts: no text, card, reasoning
    // or activity to show. System lines and live replies are kept.
    if (
      m.authorType === "agent" &&
      systemText === null &&
      !m.streaming &&
      !m.content?.trim() &&
      !m.card &&
      !m.reasoning &&
      !hasActivityTimeline(m) &&
      !m.interrupted &&
      !m.stopped &&
      !m.cutOff
    ) return null;
    const sameTaskTurn = (item: any) => {
      if (blockKey(item) === key) return true;
      if (m.replyToMessageId && item?.replyToMessageId === m.replyToMessageId) return true;
      const itemIndex = timelinePositions.get(String(item?._id));
      if (itemIndex === undefined) return false;
      const from = Math.min(index, itemIndex);
      const to = Math.max(index, itemIndex);
      return !timeline.slice(from + 1, to).some((row: any) => row.authorType === "user");
    };
    const messageAgent = m.authorType === "agent"
      ? (agents as any)?.find((a: any) => a._id === m.agentId)
      : undefined;
    const isCto = /^(cto|architect)$/i.test(String(messageAgent?.role ?? ""));
    const hasEarlierCtoReply = timeline.slice(0, index).some((item: any) => {
      if (!sameTaskTurn(item) || item.authorType !== "agent" || systemLineText(item, (name) => roleLabelForName(agents, name)) !== null) return false;
      const agent = (agents as any)?.find((a: any) => a._id === item.agentId);
      return /^(cto|architect)$/i.test(String(agent?.role ?? ""));
    });
    const hasLaterCtoReply = timeline.slice(index + 1).some((item: any) => {
      if (!sameTaskTurn(item) || item.authorType !== "agent" || systemLineText(item, (name) => roleLabelForName(agents, name)) !== null) return false;
      const agent = (agents as any)?.find((a: any) => a._id === item.agentId);
      return /^(cto|architect)$/i.test(String(agent?.role ?? ""));
    });
    const isAssignmentForTask = (item: any) => item?.card?.kind === "assignment"
      && (String(item.card.data?.taskId ?? "") === String(key) || sameTaskTurn(item));
    const deferredAssignment = isAssignmentForTask(m) ? m : timeline.slice(0, index).find((item: any) =>
      sameTaskTurn(item) && isAssignmentForTask(item),
    );
    const deferAssignment = isAssignmentForTask(m) && hasLaterCtoReply && !hasEarlierCtoReply;
    // Anchor the live task card to the LAST CTO message in the task block:
    // that is the assignment summary the user reads. Earlier CTO replies in
    // the same block must not duplicate the card.
    // The project-chat copy of the CTO assignment may not carry taskId or
    // a card. Link it through the user message it replies to.
    const replyAnchor = timeline.find(
      (item: any) => String(item?._id) === String((m as any).replyToMessageId) && item?.authorType === "user"
    );
    const linkedTask = (tasks ?? []).find(
      (task: any) =>
        String(task.command ?? task.title ?? "").trim() === String(replyAnchor?.content ?? "").trim()
    );
    const taskForRoute = linkedTask ?? (tasks ?? []).find((t: any) => String(t._id) === key);
    const messageRouteRole = String(
      taskForRoute?.routingHint?.role ??
        taskForRoute?.responseOwner ??
        ""
    );
    const showTaskCard = (key !== "conversation" || Boolean(deferredAssignment) || Boolean(linkedTask))
      && m.authorType === "agent" && isCto && !hasLaterCtoReply && systemText === null;
    const group = activityGroups.get(index);
    if (group && !showActivityGroups) return null;
    const open = group ? (groupOpen[group.id] ?? group.expandedByDefault) : true;
    const groupRow = group && index === group.start ? (
      <div className="mt-4 pl-11">
        <ActivityGroupRow
          group={group}
          open={open}
          onToggle={() => setGroupOpen((prev) => ({ ...prev, [group.id]: !open }))}
        />
      </div>
    ) : null;
    // Legacy "Delegation: CTO → Backend (capability)" rows are tool-call
    // artifacts. The handoff card is the only place delegation is shown now.
    if (messageKindOf(String(m.content ?? "")) === "delegation") {
      return groupRow ? <div key={m._id}>{groupRow}</div> : null;
    }
    const showSpeaker = boundary || speakerOf(previous) !== speakerOf(m) || Boolean(group && index === group.start);
    const rowClass = `group relative ${showSpeaker ? "mt-8" : "mt-4"} flex gap-3 rounded-xl transition-colors duration-700 ${flashId === String(m._id) ? "bg-hover" : ""}`;
    const inner = (
      <>
        {index === firstNewIndex && (
          <div role="separator" aria-label="New messages" className="mb-3 mt-9 flex items-center gap-3">
            <span className="h-px flex-1 bg-line" />
            <span className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
              <span className="h-1.5 w-1.5 rounded-full bg-ink" />
              New
            </span>
          </div>
        )}
        {boundary && (
          <div className="mb-2 mt-9 flex items-center gap-3 text-[12px] text-ink-3">
            <span className="h-px flex-1 bg-line" />
            <span className="max-w-[60%] truncate">{taskTitle(key)}</span>
            <span className="h-px flex-1 bg-line" />
          </div>
        )}
        {groupRow}
        {!open ? null : systemText !== null ? (
          <>
            {!isRoutingStatus(m) && !(m.projectId && systemText === "Task created · planning") && (
              <SystemLineRow id={`message-${m._id}`} text={systemText} time={formatTime(m._creationTime)} className="my-5" />
            )}
            {m.card && !deferAssignment && (
              <div className="mx-auto mt-3 w-full max-w-3xl">
                <ChatCard card={m.card} />
              </div>
            )}
          </>
        ) : animate ? (
          <motion.div
            key={m._id}
            id={`message-${m._id}`}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2, delay: Math.min(index * 0.03, 0.18) }}
            className={rowClass}
          >
            {renderMessageBody(m, index, messageAgent, showSpeaker, messageRouteRole)}
          </motion.div>
        ) : (
          <div
            key={m._id}
            id={`message-${m._id}`}
            className={rowClass}
          >
            {renderMessageBody(m, index, messageAgent, showSpeaker, messageRouteRole)}
          </div>
        )}
        {showTaskCard && (() => {
          const taskCardKey = String(deferredAssignment?.card?.data?.taskId ?? key);
          const cardTask =
            (tasks ?? []).find((t: any) => String(t._id) === taskCardKey) ?? linkedTask;
          if (!cardTask && !deferredAssignment) return null;
          const resolvedTaskId = String(cardTask?._id ?? taskCardKey);
          // Plan reviews render as their own Plan card message, not here.
          const pending = pendingItems.filter((a: any) => String(a.taskId) === resolvedTaskId && a.status === "pending" && a.kind !== "plan");
          const qaEvents = (projectEvents ?? []).filter((e: any) => String(e.taskId) === resolvedTaskId && e.type === "task.check");
          return (
            <div className="ml-11 mt-2 space-y-2">
              {deferredAssignment && <ChatCard card={deferredAssignment.card} />}
              {pending.map((a: any) => (
                <ApprovalCard
                  key={a._id}
                  approval={a}
                  agent={(agents as any)?.find((agent: any) => agent._id === a.requestedByAgentId) ?? null}
                  taskTitle={cardTask?.title ?? deferredAssignment?.card?.data?.title ?? "task"}
                  onApprove={approve}
                  onReject={reject}
                  onHold={hold}
                  onRespond={respond}
                  onReview={onSelectTask}
                />
              ))}
              {qaEvents.length > 0 && !tasksWithQaCard.has(resolvedTaskId) && <QaPanel events={qaEvents} />}
            </div>
          );
        })()}
      </>
    );
    return <div key={m._id}>{inner}</div>;
  };

  const renderUserBody = (m: any) => (
    <div className="ml-auto flex min-w-0 max-w-[min(85%,42rem)] flex-col items-end">
      <div className="mb-1 flex items-center gap-1.5 pr-1 text-[12px] text-ink-3">
        {m.pinned && <Pin size={11} className="text-ink" aria-label="Pinned" />}
        <span>{formatTime(m._creationTime)}</span>
      </div>
      <div className="flex min-w-0 max-w-full items-center gap-1.5">
        {/* Optimistic bubble (not saved yet): no actions on a placeholder id. */}
        {!m.optimistic && <MessageActions
          inline
          pinned={Boolean(m.pinned)}
          messageId={m._id}
          content={m.content}
          taskId={blockKey(m) !== "conversation" ? blockKey(m) : undefined}
          onTogglePin={() => togglePin(m._id, !m.pinned)}
          onOpenTask={onSelectTask}
          onReply={onReply && m.content?.trim() ? () => onReply(m) : undefined}
          onEditDraft={onEditDraft && m.content?.trim() ? () => onEditDraft(m) : undefined}
          personal={!m.projectId}
        />}
        <div className="relative min-w-0 rounded-2xl bg-bubble-sent px-4 py-3 text-bubble-sent-ink [&_p]:my-0">
          <BubbleTail side="end" className="text-bubble-sent" />
          {m.quotedMessageId && (() => {
            const quoted = timeline.find((q: any) => q._id === m.quotedMessageId);
            return <QuotedSnippet quote={quoted ? quoteOf(quoted, agents) : null} onJump={jumpToQuoted} inverted />;
          })()}
          <MessageText content={m.content ?? ""} maskSecrets />
        </div>
      </div>
      {m.replyStatus === "failed" && !interruptedFor.has(String(m._id)) && (
        <ReplyInterrupted userMessageId={String(m._id)} reason={m.error} align="end" />
      )}
      {m.replyStatus === "stopped" && !stoppedFor.has(String(m._id)) && <ReplyStopped align="end" />}
    </div>
  );

  const renderMessageBody = (m: any, index: number, messageAgent: any, showSpeaker = true, _routeRole?: string) => m.authorType !== "agent" ? renderUserBody(m) : (
    <>
      {/* The avatar opens a speaker group; later replies keep its column. */}
      {showSpeaker ? (
        <InitialAvatar agent avatarParams={messageAgent?.avatarParams} name={roleLabel(messageAgent?.role)} size={32} />
      ) : (
        <span aria-hidden="true" className="w-8 shrink-0" />
      )}
      <div className="min-w-0 flex-1">
        {showSpeaker ? (
          <div className={`flex items-baseline gap-2 text-[12.5px] ${onReply ? "pr-16" : "pr-9"}`}>
            <SpeakerName agent={messageAgent} />
            <span className="text-ink-3">
              {formatTime(m._creationTime)}
              {(() => {
                const kind = messageKindOf(m.content);
                const tag = kind === "evaluation" ? "evaluated" : kind === "planning" ? "plan" : kind === "design" ? "design" : null;
                return tag ? ` · ${tag}` : null;
              })()}
            </span>
            {m.pinned && <Pin size={12} className="self-center text-ink" aria-label="Pinned" />}
          </div>
        ) : m.pinned ? (
          <Pin size={12} className="text-ink" aria-label="Pinned" />
        ) : null}
        <MessageActions
          pinned={Boolean(m.pinned)}
          messageId={m._id}
          content={m.content}
          taskId={blockKey(m) !== "conversation" ? blockKey(m) : undefined}
          onTogglePin={() => togglePin(m._id, !m.pinned)}
          onOpenTask={onSelectTask}
          onReply={onReply && m.content?.trim() && !isLive(m) ? () => onReply(m) : undefined}
          // Personal chat replies carry no project: no second opinion (plan 039 D8).
          onSecondOpinion={m.projectId && m.content?.trim() && !isLive(m) ? () => void requestOpinion(String(m._id)) : undefined}
          personal={!m.projectId}
        />
        {hasActivityTimeline(m) && (() => {
          // Activity timeline replaces the Thought line and the separate
          // Checked / Unverified lines for replies that carry it.
          const hasText = Boolean(m.content?.trim());
          const live = isLive(m);
          return (
            <>
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <ActivityTimeline
                    message={m}
                    live={live}
                    checkedLabel={Array.isArray(m.checkedFiles) && m.checkedFiles.length > 0 ? checkedFilesLabel(m.checkedFiles) : null}
                    unverifiedLabel={Array.isArray(m.unverifiedRefs) && m.unverifiedRefs.length > 0 ? unverifiedRefsLabel(m.unverifiedRefs) : null}
                  />
                </div>
              </div>
              {hasText && (
                <div className="relative mt-2 w-fit min-w-0 max-w-[min(100%,48rem)] rounded-2xl bg-bubble px-4 py-3 text-ink [&_p]:my-0">
                  <BubbleTail side="start" className="text-bubble" />
                  <HandoffLine handoff={m.handoff} />
                  {!hasHandoff(m) && (
                    <MessageText content={parseOptions(m.content).text} isAnimating={live || (conversationTyping && index === timeline.length - 1)} />
                  )}
                </div>
              )}
              {!live && hasText && (
                <button type="button" onClick={() => setInspectId(String(m._id))} className="mt-1 text-[12px] text-ink-3 hover:text-ink">
                  Inspect context
                </button>
              )}
              {hasText && !live && opinions.get(String(m._id)) && <ChatOpinionLine opinion={opinions.get(String(m._id))!} />}
              {hasText && isOfferUsed(m.taskOffer) && (
                <TaskCreatedLink taskId={String(m.taskOffer.usedTaskId)} title={taskTitle(String(m.taskOffer.usedTaskId))} onOpen={onSelectTask} />
              )}
              {hasText && String(m._id) === suggestTaskId && taskState[String(m._id)] !== "done" && (
                <CreateTaskButton
                  busy={taskState[String(m._id)] === "busy"}
                  onClick={async () => {
                    const id = String(m._id);
                    setTaskState((st) => ({ ...st, [id]: "busy" }));
                    try {
                      await onCreateTaskFrom?.(id);
                      setTaskState((st) => ({ ...st, [id]: "done" }));
                    } catch {
                      setTaskState((st) => { const { [id]: _drop, ...rest } = st; return rest; });
                    }
                  }}
                />
              )}
            </>
          );
        })()}
        {!hasActivityTimeline(m) && (() => {
          const showReasoning = !m.card && (m.reasoning || !m.content?.trim());
          const showText = !(m.card && !m.content?.trim());
          if (!showReasoning && !showText) return null;
          const hasText = showText && Boolean(m.content?.trim());
          return (
            <>
              {/* Reasoning is meta, so it sits above the bubble; while the
                  reply has no text yet the bubble itself shows Thinking. */}
              {showReasoning && hasText && (
                <div className="mt-1 flex items-start gap-3">
                  <div className="min-w-0">
                    <ReasoningLine text={m.reasoning} running={false} seconds={m.reasoningDurationMs} />
                  </div>
                </div>
              )}
              <div className="relative mt-2 w-fit min-w-0 max-w-[min(100%,48rem)] rounded-2xl bg-bubble px-4 py-3 text-ink [&_p]:my-0">
                <BubbleTail side="start" className="text-bubble" />
                {hasText ? (
                  <>
                    <HandoffLine handoff={m.handoff} />
                    {!hasHandoff(m) && (
                      <MessageText
                        content={parseOptions(m.content).text}
                        isAnimating={isLive(m) || (conversationTyping && index === timeline.length - 1)}
                      />
                    )}
                  </>
                ) : (
                  <ReasoningLine text={m.reasoning} running={isLive(m)} seconds={m.reasoningDurationMs} />
                )}
              </div>
              {m.authorType === "agent" && hasText && !isLive(m) && !m.card && (!m.taskId || Boolean(m.reasoning)) && (
                <button type="button" onClick={() => setInspectId(String(m._id))} className="mt-1 text-[12px] text-ink-3 hover:text-ink">
                  Inspect context
                </button>
              )}
              {hasText && !isLive(m) && Array.isArray(m.checkedFiles) && m.checkedFiles.length > 0 && (
                <CheckedFilesLine files={m.checkedFiles} />
              )}
              {hasText && !isLive(m) && Array.isArray(m.unverifiedRefs) && m.unverifiedRefs.length > 0 && (
                <UnverifiedRefsLine refs={m.unverifiedRefs} />
              )}
              {hasText && !isLive(m) && opinions.get(String(m._id)) && <ChatOpinionLine opinion={opinions.get(String(m._id))!} />}
              {hasText && isOfferUsed(m.taskOffer) && (
                <TaskCreatedLink taskId={String(m.taskOffer.usedTaskId)} title={taskTitle(String(m.taskOffer.usedTaskId))} onOpen={onSelectTask} />
              )}
              {hasText && String(m._id) === suggestTaskId && taskState[String(m._id)] !== "done" && (
                <CreateTaskButton
                  busy={taskState[String(m._id)] === "busy"}
                  onClick={async () => {
                    const id = String(m._id);
                    setTaskState((st) => ({ ...st, [id]: "busy" }));
                    try {
                      await onCreateTaskFrom?.(id);
                      setTaskState((st) => ({ ...st, [id]: "done" }));
                    } catch {
                      setTaskState((st) => { const { [id]: _drop, ...rest } = st; return rest; });
                    }
                  }}
                />
              )}
            </>
          );
        })()}
        {m.interrupted && m.replyToMessageId && <ReplyInterrupted userMessageId={String(m.replyToMessageId)} />}
        {m.stopped && <ReplyStopped />}
        {m.cutOff && !m.streaming && <ReplyCutOff messageId={String(m._id)} reason={m.cutOff.reason} />}
        {m.card && (
          <div className="mt-2 max-w-3xl">
            <ChatCard card={m.card} />
          </div>
        )}
        {(() => {
          if (m.authorType !== "agent") return null;
          const { options } = parseOptions(m.content);
          if (options.length === 0) return null;
          const next = timeline[index + 1];
          const pickedMsg = next?.authorType === "user" ? (next.content ?? "") : "";
          // Only the explicit "I choose <id>" form counts: a title substring
          // match picked the wrong option ("Dark" in "Dark & Light").
          const pickedId = options.find((o) => new RegExp(`^I choose ${o.id}\\b`, "i").test(pickedMsg))?.id;
          // The mockup's second chip: does the CTO endorse the
          // pick in its next reply?
          let ctoAgrees = false;
          if (pickedId) {
            for (let i = index + 2; i < timeline.length && i < index + 6; i += 1) {
              const candidate = timeline[i];
              if (!candidate || candidate.authorType !== "agent") continue;
              const role = (agents as any)?.find((a: any) => a._id === candidate.agentId)?.role;
              if (!/^(cto|architect|orchestrator|planner)$/i.test(role ?? "")) continue;
              ctoAgrees = /^\s*i agree\b/i.test(candidate.content ?? "");
              break;
            }
          }
          // The pick auto-creates a task ("Task created from
          // your pick"); bind the card to that task's live
          // status so the card evolves with execution.
          let linkedTaskId: string | undefined;
          let linkedTaskStatus: string | undefined;
          if (pickedId) {
            for (let i = index + 2; i < timeline.length; i += 1) {
              const candidate = timeline[i];
              if (
                candidate?.taskId &&
                typeof candidate.content === "string" &&
                candidate.content.startsWith("Task created from your pick")
              ) {
                linkedTaskId = candidate.taskId;
                linkedTaskStatus = (tasks ?? []).find((t: any) => t._id === candidate.taskId)?.status;
                break;
              }
            }
          }
          return (
            <OptionCards
              options={options}
              pickedId={pickedId}
              ctoAgrees={ctoAgrees}
              taskId={linkedTaskId}
              taskStatus={linkedTaskStatus}
              disabled={chatSending}
              onPick={(option) => onPickProposal(`I choose ${option.id}: ${option.title}`)}
              onOpenTask={onSelectTask}
            />
          );
        })()}
      </div>
    </>
  );

  return (
    <CardSurfaceProvider value={cardSurface}>
      {inspectId && <ContextDrawer messageId={inspectId} onClose={() => setInspectId(null)} />}
      {loading && <SectionLoading rows={2} />}
      {history && !loading && <HistoryBar history={history} />}
      {virtualized ? (
        <div ref={listRef} style={{ height: virtualizer.getTotalSize(), position: "relative", width: "100%" }}>
          {virtualizer.getVirtualItems().map((vi) => {
            const m = timeline[vi.index];
            return (
              <div
                key={vi.key}
                ref={virtualizer.measureElement}
                data-index={vi.index}
                style={{ position: "absolute", top: 0, left: 0, width: "100%", transform: `translateY(${vi.start - virtualizer.options.scrollMargin}px)` }}
              >
                {renderItem(m, vi.index, false)}
              </div>
            );
          })}
        </div>
      ) : (
        <div ref={listRef}>{timeline.map((m: any, index: number) => renderItem(m, index, true))}</div>
      )}
      {conversationTyping && typingAgent && (
        <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }} className="mt-6 flex gap-3" aria-live="polite">
          <InitialAvatar agent avatarParams={typingAgent.avatarParams} name={roleLabel(typingAgent.role)} size={32} />
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline gap-2 text-[12.5px]"><SpeakerName agent={typingAgent} /></div>
            <div className="relative mt-2 w-fit rounded-2xl bg-bubble px-4 py-3">
              <BubbleTail side="start" className="text-bubble" />
              <ReasoningLine running />
            </div>
          </div>
        </motion.div>
      )}
      {conversationTyping && !typingAgent && (
        <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }} className="mt-6 flex justify-center" aria-live="polite">
          <div className="relative rounded-2xl bg-bubble px-4 py-3">
            <BubbleTail side="start" className="text-bubble" />
            <ReasoningLine running />
          </div>
        </motion.div>
      )}
      {liveQa && (
        <p role="status" aria-live="polite" className="my-5 truncate px-4 text-center text-[13px] text-ink-3">
          QA is checking{" "}
          {liveQa.url ? <span className="font-mono text-[12.5px] text-ink-2">{liveQa.url.replace(/^https?:\/\//, "")}</span> : "the app"}
          {liveQa.width ? ` at ${liveQa.width} px` : liveQa.label ? ` (${liveQa.label})` : ""}
        </p>
      )}
      {!loading && !timeline.length && <ChatEmptyState />}
    </CardSurfaceProvider>
  );
}
