import { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Link } from "@/lib/spaRouter";
import { useMutation, useQuery } from "@fhara/runtime/react";
import { reconcileOptimistic } from "@/lib/optimisticChat";
import { api } from "@fhara/runtime/api";
import TaskBoard from "./TaskBoard";
import { useToast } from "./Toasts";
import ConfirmDialog, { type ConfirmRequest } from "./ConfirmDialog";
import QueryBoundary from "./shell/QueryBoundary";
import { dispatchChatTyping } from "@/lib/chatTyping";
import { isClosedStatus } from "@/lib/taskStatus";
import { statusFromLeases, type LeaseEntry, type StatusMap } from "@/lib/teamStatus";
import ChatComposer from "./chat/ChatComposer";
import { useReplyStop } from "./chat/useReplyStop";
import { isReplySettled } from "@/lib/stopControl";
import { useProjectSlash } from "./chat/useProjectSlash";
import ChatHeader, { type ChatTab } from "./chat/ChatHeader";
import ManageProjectModal from "./chat/ManageProjectModal";
import MessageList from "./chat/MessageList";
import { quoteOf, type ChatQuote } from "./chat/QuoteBlock";
import FilesView from "./chat/FilesView";
import { useChatQueue } from "./chat/useChatQueue";
import { useDraftMentions } from "./chat/useDraftMentions";
import { useWorkspace } from "@/app/WorkspaceContext";
import { clockTime, isSameDay, shortDate } from "@/lib/format";
import { projectMembers } from "@/lib/projectMembers";
import { projectDefaultPermissionMode, type PermissionMode } from "@/api/functions/lib/permissionModes";
import { composeOfferedTask } from "@/api/functions/lib/chat/intent";
import DecisionsTray, { trayPlaceholder } from "./chat/DecisionsTray";
import AutomationHoldLine from "./chat/AutomationHoldLine";
import TaskDock from "./chat/TaskDock";
import { dockTasks } from "@/lib/taskDock";
import { useMessageHistory } from "@/lib/useMessageHistory";
import { useApprovalBinding } from "./chat/useApprovalBinding";
import { useProjectSend } from "./chat/useProjectSend";
import { useModelOptions } from "./chat/useModelOptions";
import { useUnreadDivider } from "./chat/useUnreadDivider";
import { useDecisionTrayActions } from "./chat/useDecisionTrayActions";
import TaskErrorBanner from "./chat/TaskErrorBanner";

type Props = {
  projectId: string;
  tab: ChatTab;
  setTab: (t: ChatTab) => void;
  onSelectTask: (taskId: string) => void;
  onOpenAgent?: (agentId: string) => void;
  selectedTaskId: string | null;
  /** A conversation deep link: the timeline shows this conversation only. */
  conversationId?: string | null;
  /** The linked conversation is closed: no composer. */
  conversationClosed?: boolean;
};

/** Lifts the live team status out of a boundary-protected query. */
function TeamStatusFeed({ projectId, onChange }: { projectId: string; onChange: (s: StatusMap | undefined) => void }) {
  const status = useQuery(api.shell.teamStatus, { projectId: projectId as never }) as StatusMap | undefined;
  useEffect(() => onChange(status), [status, onChange]);
  return null;
}

/** Same, for the indexed pin list (falls back to messages.listPinned). */
function PinsFeed({ projectId, onChange }: { projectId: string; onChange: (p: any[] | undefined) => void }) {
  const pins = useQuery(api.pins.listForProject, { projectId: projectId as never });
  useEffect(() => onChange(pins), [pins, onChange]);
  return null;
}
function LegacyPinsFeed({ projectId, onChange }: { projectId: string; onChange: (p: any[] | undefined) => void }) {
  const pins = useQuery(api.messages.listPinned, { projectId: projectId as never });
  useEffect(() => onChange(pins), [pins, onChange]);
  return null;
}

const TARGET_KEY = (projectId: string) => `fhara-chat-target-${projectId}`;

export default function ChatPanel({ projectId, tab, setTab, onSelectTask, onOpenAgent, selectedTaskId, conversationId = null, conversationClosed = false }: Props) {
  const { openSidebar, openFilesPanel, closeFilesPanel, filesPanelOpen } = useWorkspace();
  const handleTabChange = (next: ChatTab) => {
    if (next === "files") {
      openFilesPanel();
      setTab("chat");
      return;
    }
    closeFilesPanel();
    setTab(next);
  };
  const toast = useToast();
  const project = useQuery(api.projects.get, { projectId: projectId as any });
  const { rows: messages, history } = useMessageHistory({ kind: "project", projectId }, useQuery(api.messages.listByProject, { projectId: projectId as any }));
  const tasks = useQuery(api.tasks.listByProject, { projectId: projectId as any });
  // Project-scoped (index-backed); listPendingAll read every pending row.
  const approvals = useQuery(api.approvals.listPendingForProject, { projectId: projectId as any });
  const decisions = useQuery(api.shell.decisionsForProject, { projectId: projectId as any });
  const projectEvents = useQuery(api.taskEvents.listByProject, { projectId: projectId as any });
  const allAgents = useQuery(api.agents.list, {});
  const activeConversation = useQuery(api.conversations.getActive, { projectId: projectId as any });
  const projectFiles = useQuery(api.fileChanges.listByProject, { projectId: projectId as any });
  const subtasksByTask = useQuery(api.workspace.listSubtasksByProject, { projectId: projectId as any });
  const activeByAgent = useQuery(api.executionView.activeByAgent, {});
  const modelOptions = useModelOptions();
  const approve = useMutation(api.approvals.approve);
  const reject = useMutation(api.approvals.reject);
  const hold = useMutation(api.approvals.hold);
  const respondCommand = useMutation(api.commandApprovals.respond);
  const boundTo = useApprovalBinding(approvals as any[] | undefined);
  const answerQuestion = useMutation(api.tasks.answerQuestion);
  const togglePin = useMutation(api.messages.togglePin);
  const clearChat = useMutation(api.conversations.clearChat);
  const createTask = useMutation(api.tasks.createFromCommand);
  const sendMessage = useProjectSend();
  const setChatSettings = useMutation(api.conversations.setChatSettings);
  const steerRunningReply = useMutation(api.chatReplies.steerReply);

  // Plan 041: the composer's mode and model belong to the project conversation,
  // so they survive reloads and project switches. Unset keeps plan 020/055 behaviour.
  const [permissionModeChoice, setPermissionModeChoice] = useState<PermissionMode | null>(null);
  const [modelChoice, setModelChoice] = useState<string | null>(null);
  const [workspaceChoice, setWorkspaceChoice] = useState<"local" | "worktree" | null>(null);
  const [settingsLoadedFor, setSettingsLoadedFor] = useState<string | null>(null);
  const conversation = (
    activeConversation as {
      conversation?: {
        _id: string;
        permissionMode?: PermissionMode;
        preferredModelRowId?: string;
        workspaceStrategy?: "local" | "worktree";
      };
    } | null
  )?.conversation;
  useEffect(() => {
    setPermissionModeChoice(null);
    setModelChoice(null);
    setWorkspaceChoice(null);
    setSettingsLoadedFor(null);
  }, [projectId]);
  useEffect(() => {
    const id = conversation?._id;
    if (!id || settingsLoadedFor === id) return;
    setSettingsLoadedFor(id);
    setPermissionModeChoice(conversation?.permissionMode ?? null);
    setModelChoice(conversation?.preferredModelRowId ?? null);
    setWorkspaceChoice(conversation?.workspaceStrategy ?? null);
  }, [conversation, settingsLoadedFor]);
  const persistSettings = (next: {
    permissionMode?: PermissionMode;
    preferredModelRowId?: string | null;
    workspaceStrategy?: "local" | "worktree";
  }) => {
    const id = conversation?._id;
    if (!id) return;
    void setChatSettings({
      conversationId: id as never,
      ...(next.permissionMode !== undefined ? { permissionMode: next.permissionMode } : {}),
      ...(next.preferredModelRowId !== undefined ? { preferredModelRowId: (next.preferredModelRowId ?? null) as never } : {}),
      ...(next.workspaceStrategy !== undefined ? { workspaceStrategy: next.workspaceStrategy } : {}),
    }).catch(() => undefined);
  };
  const choosePermissionMode = (mode: PermissionMode) => {
    setPermissionModeChoice(mode);
    persistSettings({ permissionMode: mode });
  };
  const chooseModel = (id: string | null) => {
    setModelChoice(id);
    persistSettings({ preferredModelRowId: id });
  };
  const chooseWorkspace = (strategy: "local" | "worktree") => {
    setWorkspaceChoice(strategy);
    persistSettings({ workspaceStrategy: strategy });
  };
  const permissionMode: PermissionMode = permissionModeChoice ?? projectDefaultPermissionMode(project as any);
  const [liveStatus, setLiveStatus] = useState<StatusMap | undefined>(undefined);
  const [pins, setPins] = useState<any[] | undefined>(undefined);
  const [manageOpen, setManageOpen] = useState(false);
  const [clearPending, setClearPending] = useState(false);
  const [clearConfirm, setClearConfirm] = useState<(ConfirmRequest & { onOk: () => void }) | null>(null);
  const scrollToMessageRef = useRef<((messageId: string) => boolean) | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const nearBottomRef = useRef(true);
  const lastMessageRef = useRef<{ _id: string; _creationTime: number } | null>(null);
  const [showScrollDown, setShowScrollDown] = useState(false);

  const projectAgentIds = (project as any)?.agentIds as string[] | undefined;
  const agents = useMemo(
    () => projectMembers((allAgents ?? []) as any[], projectAgentIds),
    [allAgents, projectAgentIds],
  );
  const pendingItems = useMemo(() => (approvals ?? []) as any[], [approvals]);

  // Team status: live read model, else derived from execution leases.
  const status: StatusMap | undefined = useMemo(() => {
    if (liveStatus) return liveStatus;
    if (!activeByAgent) return undefined;
    return statusFromLeases(activeByAgent as Record<string, LeaseEntry>, { projectId, otherProjects: "skip", checkFirst: "qa" });
  }, [liveStatus, activeByAgent, projectId]);

  const subtasksOf = useMemo(() => {
    const map = new Map<string, any[]>();
    for (const row of subtasksByTask ?? []) map.set(row.taskId, row.subtasks);
    return map;
  }, [subtasksByTask]);

  // Chat timeline = conversation messages only; task-linked messages live in
  // the task thread.
  const timeline = useMemo(
    () =>
      reconcileOptimistic((messages ?? []) as any[])
        // Plan 019: task cards posted into this chat (assignment, changes,
        // verification, QA, push) carry taskId AND conversationId — they
        // belong in the chat as well as in the task thread.
        .filter((message: any) => !message.taskId || (message.card && message.conversationId))
        // A conversation deep link shows that conversation alone.
        .filter((message: any) => !conversationId || message.conversationId === conversationId)
        .sort((a: any, b: any) => a._creationTime - b._creationTime),
    [messages, conversationId],
  );
  const lastMessage = timeline[timeline.length - 1];

  // ── "Decision needed" tray above the composer ─────────────────────
  const currentConversationId = ((activeConversation as any)?.conversation?._id as string | undefined) ?? null;

  // ── Unread "• New" divider (see useUnreadDivider). ──────
  const conversationKey = (activeConversation as any)?.conversation?._id ?? projectId;
  const { firstNewIndex, markSeen, clearDivider } = useUnreadDivider({ conversationKey, projectId, timeline, lastMessage, scrollRef });

  // ── Scrolling ───────────────────────────────────────────────────────────
  useEffect(() => void (nearBottomRef.current = true), [projectId]);
  const scrollToBottom = () => {
    const apply = () => {
      const el = scrollRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    };
    apply();
    requestAnimationFrame(() => {
      apply();
      requestAnimationFrame(apply);
    });
  };
  useEffect(() => {
    setShowScrollDown(false);
    if (tab === "chat") {
      nearBottomRef.current = true;
      scrollToBottom();
    }
  }, [tab]);
  useEffect(() => {
    const last = timeline[timeline.length - 1] as any;
    if (!last) {
      lastMessageRef.current = null;
      return;
    }
    const prev = lastMessageRef.current;
    if (prev && prev._id === last._id && prev._creationTime === last._creationTime) return;
    lastMessageRef.current = { _id: last._id, _creationTime: last._creationTime };
    if (nearBottomRef.current) scrollToBottom();
  }, [timeline]);

  // ── Chat typing (no execution lease for chat replies; time-bounded) ─────
  const [typingNow, setTypingNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setTypingNow(Date.now()), 5_000);
    return () => clearInterval(id);
  }, []);
  const fresh = lastMessage ? typingNow - lastMessage._creationTime < 300_000 : false;
  // A settled reply (answered or failed: see chatReplies) is not typing.
  const replySettled = isReplySettled(lastMessage?.replyStatus);
  const replyStop = useReplyStop(timeline);
  const conversationTyping =
    lastMessage?.authorType === "user" && fresh && !replySettled && !(tasks ?? []).some((t: any) => t.title === lastMessage?.content);

  // A reply to a teammate's message (no @mention) is answered by that
  // teammate (chat.ts replyToChat); the ghost bubble shows who.
  const quotedResponder = (() => {
    if (!conversationTyping || !lastMessage?.quotedMessageId) return undefined;
    if (/(^|[^\w@])@\w/.test(lastMessage.content ?? "")) return undefined;
    const quoted = timeline.find((m: any) => m._id === lastMessage.quotedMessageId);
    const agent = quoted?.authorType === "agent" ? agents.find((a: any) => a._id === quoted.agentId) : undefined;
    return agent && !/^(cto|architect)$/i.test(agent.role ?? "") ? agent : undefined;
  })();

  const taskTitle = (taskId: string) =>
    (tasks ?? []).find((task) => task._id === taskId)?.title ?? "task";
  const taskFromPlan = (content: string) => content.match(/^Plan dibuat\. Task (\S+)/)?.[1];
  const replyToTask = new Map<string, string>();
  for (const m of messages ?? []) {
    const taskId = (m as any).taskId ?? taskFromPlan((m as any).content ?? "");
    if ((m as any).replyToMessageId && taskId) replyToTask.set((m as any).replyToMessageId, taskId);
  }
  // A task is created from the preceding user message, but the CTO's reply
  // often has neither taskId nor an assignment card. Link that whole reply
  // chain so the live task card renders directly under the CTO message.
  for (const task of tasks ?? []) {
    const command = String((task as any).command ?? (task as any).title ?? "").trim();
    const anchor = (messages ?? []).find(
      (m: any) =>
        m.authorType === "user" &&
        (String(m.content ?? "").trim() === command ||
          (command.length > 0 && command.startsWith(String(m.content ?? "").trim())))
    );
    if (!anchor) continue;
    replyToTask.set(anchor._id, task._id);
    // Every reply in that chain belongs to the same task block, including
    // the CTO message that has neither taskId nor assignment card.
    for (const m of messages ?? []) {
      if ((m as any).replyToMessageId === anchor._id) replyToTask.set(m._id, task._id);
    }
  }
  const blockKey = (m: any) => m.taskId ?? replyToTask.get(m._id) ?? taskFromPlan(m.content ?? "") ?? "conversation";

  // ── Composer: draft, mentions, queue, target ("To <Agent>") ────────────
  const [draft, setDraft] = useState("");
  // "Reply": the message the next send quotes (quote bar above the composer).
  const [quote, setQuote] = useState<ChatQuote | null>(null);
  useEffect(() => setQuote(null), [projectId]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [chatError, setChatError] = useState("");
  const [chatSending, setChatSending] = useState(false);
  const [steering, setSteering] = useState(false);
  const [targetId, setTargetIdState] = useState<string | null>(null);
  useEffect(() => {
    if (!agents.length) return;
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(TARGET_KEY(projectId));
    } catch {
      /* storage denied */
    }
    setTargetIdState((current) => {
      if (current && agents.some((a) => a._id === current)) return current;
      // No default receiver (O4): un-mentioned messages go to the team and the server routes them.
      return stored && agents.some((a) => a._id === stored) ? stored : null;
    });
  }, [agents, projectId]);
  const setTargetId = (id: string | null) => {
    setTargetIdState(id);
    try {
      if (id) localStorage.setItem(TARGET_KEY(projectId), id);
      else localStorage.removeItem(TARGET_KEY(projectId));
    } catch {
      /* storage denied */
    }
  };
  const targetAgent = agents.find((a) => a._id === targetId);

  const mentions = useDraftMentions(draft, setDraft, project, projectFiles, agents);
  const recipientsFor = (_content?: string): string[] | undefined => {
    // Only ids picked from the mention list; never parsed out of the text.
    if (mentions.mentionedIds.length) return mentions.mentionedIds;
    return targetId ? [targetId] : undefined;
  };
  const queue = useChatQueue(
    async (content, queueId) => {
      // The queue row id doubles as the client id: a retried row never sends twice.
      await sendMessage({ projectId: projectId as any, content, preferredAgentIds: recipientsFor(content) as any, permissionMode, ...(modelChoice ? { preferredModelRowId: modelChoice as never } : {}), clientId: queueId });
    },
    (message) => setChatError(message),
    `fhara-chat-queue-${projectId}`,
  );

  const clearDraft = () => { setDraft(""); mentions.clearMentions(); setTargetId(null); return true; };
  const addToQueue = async (composed?: string) => {
    const text = (composed ?? draft).trim();
    if (!text) return false;
    const added = queue.add(await mentions.attachMentionedFiles(text));
    if (!added) return false;
    return clearDraft();
  };

  const handleChooseProposal = async (choice: string) => {
    setChatSending(true);
    try {
      await sendMessage({ projectId: projectId as any, content: choice, preferredAgentIds: recipientsFor(choice) as any, permissionMode, ...(modelChoice ? { preferredModelRowId: modelChoice as never } : {}) });
      setTargetId(null);
    } catch (err) {
      toast("error", "Failed to select option", err instanceof Error ? err.message : "Error");
    } finally {
      setChatSending(false);
    }
  };

  // The tray's item list and action runner are scoped to this chat; the
  // composer uses sendToTray to answer/decline the active item with text.
  const {
    tray, trayBusy, trayConfirm, setTrayConfirm, runTrayAction, sendToTray,
  } = useDecisionTrayActions({
    decisions, agents, timeline, currentConversationId, boundTo, onSelectTask,
    chooseProposal: handleChooseProposal,
    approve, reject, respondCommand, answerQuestion,
  });

  /** "Create task" under a reply: the pick (if any) plus the reply become the task;
   *  its @Role mentions and the offer's assignee own it (pool resolved by the server). */
  const createTaskFromMessage = async (messageId: string) => {
    const list = timeline as any[];
    const at = list.findIndex((m) => String(m._id) === messageId);
    const reply = list[at];
    if (!reply) return;
    // Same composition as a "gas" reply: the request this reply answers
    // (never a meta follow-up like "kok bikin task?") plus the reply.
    const { command, title, pick } = composeOfferedTask(
      list.map((m) => ({
        authorType: String(m.authorType ?? ""),
        content: String(m.content ?? ""),
        ...(m.taskOffer ? { taskOffer: m.taskOffer } : {}),
      })),
      at,
    );
    // The server already resolved the offer's assignee; no text parsing.
    const assignees = reply.taskOffer?.assigneeAgentId ? [reply.taskOffer.assigneeAgentId] : [];
    try {
      const taskId = await createTask({
        projectId: projectId as never,
        permissionMode,
        command,
        title,
        conversationContext: false,
        // Marks the reply's offer used: the button becomes "Task created".
        offerMessageId: messageId as never,
        ...(assignees.length ? { assignedAgentIds: assignees as never[] } : {}),
        ...((activeConversation as any)?.conversation?._id ? { conversationId: (activeConversation as any).conversation._id } : {}),
      });
      toast("success", "Task created", pick ?? undefined);
      onSelectTask(taskId as string);
    } catch (err) {
      toast("error", "Couldn't create the task", err instanceof Error ? err.message : undefined);
      throw err;
    }
  };

  const { runSlash, skillFor, slashEntries } = useProjectSlash({
    projectId,
    agents,
    permissionMode,
    conversationId: (activeConversation as any)?.conversation?._id,
    pendingItems,
    mentions,
    createTask,
    sendMessage,
    setChatError,
    onSelectTask,
  });

  // Plan 043: inject the draft into the reply that is already running. The
  // in-flight user message is `lastMessage` while the ghost is showing.
  const steerDraft = async (text: string) => {
    const id = conversationTyping ? (lastMessage as any)?._id : undefined;
    if (!id || !text.trim()) return;
    setSteering(true);
    try {
      await steerRunningReply({ messageId: id as never, text });
      setDraft("");
      mentions.clearMentions();
      toast("success", "Steered the running reply");
    } catch (error) {
      toast("error", "Could not steer the reply", error instanceof Error ? error.message : "Please try again.");
    } finally {
      setSteering(false);
    }
  };

  // `composed`: the whole message from the composer when it carries text attachments.
  const sendImmediately = async (composed?: string) => {
    const text = (composed ?? draft).trim();
    if (!text) return false;
    setChatError("");
    setChatSending(true);
    try {
      if (await sendToTray(text)) return clearDraft();
      if (!(await runSlash(text))) {
        const content = await mentions.attachMentionedFiles(text);
        const invoked = skillFor(text) ?? {};
        await sendMessage({
          projectId: projectId as any,
          content,
          preferredAgentIds: recipientsFor(content) as any,
          permissionMode,
          ...(modelChoice ? { preferredModelRowId: modelChoice as never } : {}),
          ...(quote ? { quotedMessageId: quote.messageId as any } : {}), ...invoked,
        });
      }
      setQuote(null);
      clearDivider();
      return clearDraft();
    } catch (err) {
      setChatError(err instanceof Error ? err.message : "Failed to send");
      return false;
    } finally {
      setChatSending(false);
    }
  };

  const sendAllQueued = async () => {
    setChatError("");
    setChatSending(true);
    try {
      await queue.sendAll();
    } finally {
      setChatSending(false);
    }
  };

  // Show a teammate as drafting only when the recipient is identifiable.
  // An unaddressed team message is routed by the backend, so don't mark every
  // agent as thinking while that route is still unknown to the client.
  const mentionedDraftIds = conversationTyping ? (lastMessage?.replyOptions?.preferredAgentIds ?? []) : [];
  const mentionedDraftAgent = mentionedDraftIds.length
    ? agents.find((agent: any) => agent._id === mentionedDraftIds[0])
    : undefined;
  const draftingAgent = quotedResponder ?? mentionedDraftAgent ?? targetAgent;
  const draftingIds = conversationTyping && draftingAgent ? [draftingAgent._id] : [];
  useEffect(() => {
    dispatchChatTyping({ agentIds: draftingIds as string[], active: draftingIds.length > 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-announce only when typing, target or team change
  }, [conversationTyping, targetId, agents]);

  // Auto-dispatch the queue when the agent finishes replying.
  const wasAgentTypingRef = useRef(false);
  const queuedCount = queue.items.filter((m) => m.status === "queued").length;
  useEffect(() => {
    const wasTyping = wasAgentTypingRef.current;
    wasAgentTypingRef.current = conversationTyping;
    if (wasTyping && !conversationTyping && queuedCount > 0) {
      const timer = setTimeout(() => void sendAllQueued(), 300);
      return () => clearTimeout(timer);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs only when the typing state flips
  }, [conversationTyping]);

  // ── Header data ────────────────────────────────────────────────────────
  const selectedTask = (tasks ?? []).find((task) => task._id === selectedTaskId) as any;
  // Branch pill: the selected task's branch, else the newest in-flight task's.
  const branchTask =
    (selectedTask?.branchName ? selectedTask : null) ??
    [...(tasks ?? [])]
      .filter((t: any) => t.branchName && !isClosedStatus(t.status))
      .sort((a: any, b: any) => (b.updatedAt ?? b._creationTime) - (a.updatedAt ?? a._creationTime))[0];
  const branch = branchTask ? { name: branchTask.branchName as string, taskId: branchTask._id as string } : null;
  const openTaskCount = (tasks ?? []).filter((t: any) => !isClosedStatus(t.status)).length;
  const docked = useMemo(() => dockTasks((tasks ?? []) as any[], currentConversationId), [tasks, currentConversationId]);

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const formatMessageTime = (createdAt: number) => {
    const hm = clockTime(createdAt);
    if (now - createdAt < 60_000) return "just now";
    if (isSameDay(createdAt, now)) return hm;
    return `${shortDate(createdAt)}, ${hm}`;
  };

  // Dismissible agent-error banners for the selected task.
  const taskEvents = useQuery(api.taskEvents.listByTask, selectedTask ? { taskId: selectedTask._id } : "skip");
  const dismissedKey = `fhara-dismissed-errors-${projectId}`;
  const [dismissedErrors, setDismissedErrors] = useState<Set<string>>(() => {
    if (typeof window === "undefined") return new Set();
    try {
      return new Set(JSON.parse(sessionStorage.getItem(dismissedKey) ?? "[]") as string[]);
    } catch {
      return new Set();
    }
  });
  const dismissError = (errorId: string) =>
    setDismissedErrors((dismissed) => {
      const next = new Set(dismissed).add(errorId);
      try {
        sessionStorage.setItem(dismissedKey, JSON.stringify([...next]));
      } catch {
        /* storage denied */
      }
      return next;
    });
  const taskErrors = (taskEvents ?? []).filter((event: any) => event.type === "task.error");

  const confirmClearChat = async () => {
    setClearPending(true);
    try {
      await clearChat({ projectId: projectId as never });
      setDraft("");
      setQuote(null);
      queue.clear();
      mentions.setMention(null);
      toast("success", "Chat cleared");
      setClearConfirm(null);
    } catch (err) {
      toast("error", "Failed to clear chat", err instanceof Error ? err.message : "Failed to clear chat");
    } finally {
      setClearPending(false);
    }
  };

  return (
    <main className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-canvas p-0 min-[980px]:p-3 xl:p-4">
      <QueryBoundary>
        <TeamStatusFeed projectId={projectId} onChange={setLiveStatus} />
      </QueryBoundary>
      <QueryBoundary fallback={<LegacyPinsFeed projectId={projectId} onChange={setPins} />}>
        <PinsFeed projectId={projectId} onChange={setPins} />
      </QueryBoundary>

      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden border border-line bg-panel shadow-card min-[980px]:rounded-[22px]">
      <ChatHeader
        project={project as any}
        agents={agents}
        status={status}
        tab={filesPanelOpen ? "files" : tab}
        onTab={handleTabChange}
        openTaskCount={openTaskCount}
        branch={branch}
        onOpenTask={onSelectTask}
        pins={pins}
        onJumpToPin={(m) => {
          if (m.taskId) {
            onSelectTask(m.taskId);
            return;
          }
          setTab("chat");
          setTimeout(() => {
            if (!scrollToMessageRef.current?.(m._id)) toast("info", "That message is no longer in the loaded chat history.");
          }, 80);
        }}
        onUnpin={(id) => void togglePin({ messageId: id as never, pinned: false })}
        onOpenAgent={onOpenAgent}
        onManage={() => project && setManageOpen(true)}
        onClearChat={() =>
          setClearConfirm({
            title: "Clear this chat?",
            message: "Every chat message in this project will be deleted, except pinned messages. Tasks themselves are kept.",
            confirmLabel: "Clear chat",
            onOk: () => void confirmClearChat(),
          })
        }
        onOpenDrawer={openSidebar}
        formatTime={formatMessageTime}
      />

      <div
        ref={scrollRef}
        onScroll={() => {
          const el = scrollRef.current;
          if (!el) return;
          const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
          nearBottomRef.current = dist <= 120;
          setShowScrollDown(tab === "chat" && dist > 120);
          if (dist <= 120) markSeen();
        }}
        className="shell-scroll relative min-h-0 flex-1 overflow-y-auto overscroll-contain bg-canvas"
      >
      <div className={tab === "chat" ? "mx-auto w-full max-w-[960px] px-5 pb-10 pt-8 sm:px-8 lg:px-10" : "px-4 pb-6 pt-4 sm:px-8 lg:px-10"}>
        {taskErrors
          .filter((event: any) => !dismissedErrors.has(String(event._id)))
          .map((event: any) => (
            <TaskErrorBanner key={event._id} failureKind={event.payload?.failureKind} message={event.payload?.message} onDismiss={() => dismissError(String(event._id))} />
          ))}
        {tab === "chat" ? (
          <MessageList
            timeline={timeline}
            scrollRef={scrollRef}
            firstNewIndex={firstNewIndex}
            agents={agents}
            tasks={tasks}
            subtasksOf={subtasksOf}
            pendingItems={pendingItems}
            projectEvents={projectEvents}
            projectApprovalMode={(project as any)?.approvalMode ?? "ask"}
            loading={messages === undefined}
            showActivityGroups={false}
            history={history}
            scrollToMessageRef={scrollToMessageRef}
            chatSending={chatSending}
            conversationTyping={conversationTyping}
            typingAgent={draftingAgent}
            onSelectTask={onSelectTask}
            approve={(approvalId) => approve({ approvalId: approvalId as any, ...boundTo(approvalId) })}
            reject={(approvalId) => reject({ approvalId: approvalId as any, ...boundTo(approvalId) })}
            hold={(approvalId) => hold({ approvalId: approvalId as any })}
            respond={(approvalId, decision) => respondCommand({ approvalId: approvalId as any, decision, ...boundTo(approvalId) })}
            togglePin={(messageId, pinned) => void togglePin({ messageId: messageId as never, pinned })}
            onPickProposal={(choice) => void handleChooseProposal(choice)}
            onCreateTaskFrom={createTaskFromMessage}
            onReply={(m) => setQuote(quoteOf(m, agents))}
            onEditDraft={(m) => {
              setDraft(m.content ?? "");
              mentions.clearMentions();
              setQuote(null);
              setTimeout(() => {
                const input = document.querySelector<HTMLTextAreaElement>("[data-chat-composer-input]");
                input?.focus();
                const end = input?.value.length ?? 0;
                input?.setSelectionRange(end, end);
              }, 0);
            }}
            formatTime={formatMessageTime}
            taskTitle={taskTitle}
            blockKey={blockKey}
          />
        ) : (
          <motion.div key={tab} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} className="pt-4">
            {tab === "files" ? (
              <FilesView project={project} />
            ) : (
              <TaskBoard projectId={projectId} selectedTaskId={selectedTaskId} onSelectTask={onSelectTask} />
            )}
          </motion.div>
        )}
      </div>
      </div>

      {showScrollDown && tab === "chat" && (
        <button
          type="button"
          onClick={() => scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" })}
          aria-label="Scroll to newest"
          className="absolute bottom-36 left-1/2 z-20 flex h-9 w-9 -translate-x-1/2 items-center justify-center rounded-full border border-line bg-panel text-ink-2 shadow-lg outline-none hover:text-ink focus-visible:ring-2 focus-visible:ring-ink/30"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>
      )}

      <ConfirmDialog request={clearConfirm} pending={clearPending} onCancel={() => setClearConfirm(null)} onConfirm={() => clearConfirm?.onOk()} />
      <ConfirmDialog request={trayConfirm} pending={trayBusy !== null} onCancel={() => setTrayConfirm(null)} onConfirm={() => trayConfirm?.onOk()} />
      {manageOpen && project && (
        <ManageProjectModal projectId={projectId} project={project as any} onClose={() => setManageOpen(false)} />
      )}

      {tab === "chat" && (
        <div className="mx-auto w-full max-w-[960px]">
        <>
          <AutomationHoldLine />
          <DecisionsTray tray={tray} busy={trayBusy} onAction={(item, action) => void runTrayAction(item, action)} />
          {conversationId && (conversationClosed || conversationId !== currentConversationId) ? (
            <p role="status" className="shrink-0 border-t border-line bg-panel px-4 py-3 text-[13px] text-ink-3 sm:px-9 lg:px-11">
              This conversation is no longer active.{" "}
              <Link href={`/project/${projectId}`} className="text-ink-2 hover:text-ink">Open the project chat</Link>
            </p>
          ) : <ChatComposer
            placeholder={tray.active ? trayPlaceholder(tray.current) : undefined}
            onKeyIntercept={(e) => {
              if (!tray.active || !tray.current) return false;
              if (e.key === "Escape") {
                e.preventDefault();
                tray.setCollapsed(true);
                return true;
              }
              if (e.key === "Enter" && !e.shiftKey && !e.altKey && !draft.trim()) {
                const primary = tray.current.actions.find((a) => a.primary);
                if (!primary || trayBusy) return false;
                e.preventDefault();
                void runTrayAction(tray.current, primary);
                return true;
              }
              return false;
            }}
            draft={draft}
            onDraftChange={mentions.handleInput}
            onSend={sendImmediately}
            onQueue={addToQueue}
            sending={chatSending}
            error={chatError}
            mention={mentions.mention}
            mentionResults={mentions.results}
            agentResults={mentions.agentResults}
            onInsertMention={mentions.insert}
            onInsertAgent={mentions.insertAgent}
            onDismissMention={() => mentions.setMention(null)}
            queue={queue.items}
            editingId={editingId}
            onEdit={setEditingId}
            onEditContent={queue.update}
            onMove={queue.move}
            onRemove={queue.remove}
            onRetry={(id) => {
              setChatError("");
              void queue.retry(id);
            }}
            onSendAll={() => void sendAllQueued()}
            projectName={(project as any)?.name ?? "the team"}
            targets={agents}
            targetId={targetId}
            onTargetChange={setTargetId}
            permissionMode={permissionMode}
            onPermissionModeChange={choosePermissionMode}
            models={modelOptions}
            modelId={modelChoice}
            onModelChange={chooseModel}
            workspaceStrategy={workspaceChoice}
            onWorkspaceStrategyChange={chooseWorkspace}
            quote={quote}
            onCancelQuote={() => setQuote(null)}
            slashCommands={slashEntries}
            stop={replyStop}
            steer={conversationTyping ? { onSteer: (text) => void steerDraft(text), busy: steering } : null}
            dock={<TaskDock tasks={docked} agents={agents} onOpenTask={onSelectTask} projectId={projectId} />}
          />}
          {decisions?.pickup && !decisions.pickup.workerOnline && decisions.pickup.queuedTasks + decisions.pickup.pendingMessages > 0 && (
            <p role="status" className="-mt-2 shrink-0 bg-panel px-4 pb-2 text-[12.5px] text-ink-3 sm:px-9 lg:px-11">
              Waiting for a worker to pick this up… no worker is online yet.
            </p>
          )}
        </>
        </div>
      )}
      </div>
    </main>
  );
}
