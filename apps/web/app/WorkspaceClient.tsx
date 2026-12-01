
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter, useSearchParams } from "@/lib/spaRouter";
import { AnimatePresence, motion } from "framer-motion";
import Sidebar from "@/components/Sidebar";
import TaskThreadPanel from "@/components/TaskThreadPanel";
import ProjectFilesPanel from "@/components/ProjectFilesPanel";
import { useMutation, useQuery } from "@fhara/runtime/react";
import ConfirmDialog, { type ConfirmRequest } from "@/components/ConfirmDialog";
import { useToast } from "@/components/Toasts";
import { api } from "@fhara/runtime/api";
import { DESKTOP_QUERY, useMediaQuery } from "@/lib/useMediaQuery";
import { takeRequestedThread } from "@/lib/pendingThread";
import { threadLinkView, type ThreadLink } from "@/lib/threadTree";
import ThreadNotFound from "@/components/shell/ThreadNotFound";
import { SectionLoading, WorkspaceProvider, type Agent, type Task, type WorkspaceContextValue } from "./WorkspaceContext";
import { PANEL_DEFAULT_WIDTH, panelMaxWidthForViewport } from "@/lib/useResizablePanel";

/** Keep the chat airy on narrower desktops: a newly opened thread starts as a rail. */
const defaultThreadCollapsed = (width: number) => width < 1400;

function WorkspaceShell({
  projectId,
  threadId,
  children,
}: {
  projectId: string;
  /** Deep-linked thread (`/project/:projectId/:threadId`); opens once the task list is known. */
  threadId?: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  // `?task=` survives from older links; thread links otherwise hand the
  // thread over in app state (see `lib/pendingThread.ts`).
  const taskParam = searchParams.get("task");
  const filesTabParam = searchParams.get("tab") === "files";
  const isDesktop = useMediaQuery(DESKTOP_QUERY, true);
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);
  const panelMaxWidth = panelMaxWidthForViewport(viewportWidth);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [threadCollapsed, setThreadCollapsed] = useState(() => defaultThreadCollapsed(window.innerWidth));
  const [panelWidth, setPanelWidth] = useState(() => Math.min(PANEL_DEFAULT_WIDTH, panelMaxWidth));
  const [highlightAgentId, setHighlightAgentId] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [filesPanelOpen, setFilesPanelOpen] = useState(false);
  const userClosedRef = useRef(false);
  /** The deep link (`project:thread`) whose selection was applied; see the deep-link effect. */
  const appliedLinkRef = useRef<string | null>(null);
  /** Thread handed over by the link that opened this project (see `lib/pendingThread.ts`). */
  const requestedThread = useRef<{ projectId: string; taskId: string | null } | null>(null);

  useEffect(() => {
    const updateViewportWidth = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", updateViewportWidth);
    return () => window.removeEventListener("resize", updateViewportWidth);
  }, []);

  useEffect(() => {
    setPanelWidth((width) => Math.min(width, panelMaxWidth));
  }, [panelMaxWidth]);

  const openAgent = (agentId: string) => {
    setHighlightAgentId(agentId);
  };
  // `projects.get` returns null for a deleted project or a malformed id.
  const project = useQuery(api.projects.get, { projectId });
  // A deep link (`/project/:projectId/:threadId`) opens the thread as the main
  // view, not the project chat.
  const deepLinked = Boolean(threadId && selectedTaskId === threadId);
  const tasks = useQuery(
    api.tasks.listByProject,
    project ? { projectId: project._id } : "skip",
  );
  // What the deep link's id names in this project: a task, a conversation, or nothing.
  const link = useQuery(api.threads.resolveLink, project && threadId ? { projectId: project._id, threadId } : "skip") as
    | ThreadLink
    | undefined;
  const linkView = threadId ? threadLinkView(projectId, project === null ? null : link) : null;
  const allAgents = useQuery(api.agents.list, {});
  const projectAgentIds = project?.agentIds;
  const agents = projectAgentIds
    ? allAgents?.filter((agent) => projectAgentIds.includes(agent._id))
    : allAgents;

  useEffect(() => {
    if (project === null) router.replace("/");
  }, [project, router]);

  const removeTask = useMutation(api.tasks.remove);
  const toast = useToast();
  const [confirmReq, setConfirmReq] = useState<(ConfirmRequest & { onOk: () => void }) | null>(null);
  const [confirmPending, setConfirmPending] = useState(false);

  const deleteTask = (task: Task) => {
    setConfirmReq({
      title: `Delete task "${task.title}"?`,
      message: "This task and all of its history will be deleted permanently.",
      confirmLabel: "Delete task",
      onOk: () => { void confirmDeleteTask(task); },
    });
  };

  const confirmDeleteTask = async (task: Task) => {
    setConfirmPending(true);
    try {
      await removeTask({ taskId: task._id as never });
      setSelectedTaskId((current) => (current === task._id ? null : current));
      toast("success", "Task deleted", task.title);
      setConfirmReq(null);
    } catch (err) {
      toast("error", "Failed to delete task", err instanceof Error ? err.message : "Failed to delete task");
    } finally {
      setConfirmPending(false);
    }
  };

  // Project switch resets the thread; a `?task=` link (old bookmarks, Needs
  // you) or a thread handed over by `requestThread` opens that task's thread.
  // Parents' effects run after children's, so the reset and the deep link
  // live in the same effect.
  useEffect(() => {
    // Taken once per project; the ref makes a StrictMode replay of this
    // effect open the same thread instead of clearing it.
    const requested =
      requestedThread.current?.projectId === projectId
        ? requestedThread.current.taskId
        : takeRequestedThread(projectId);
    requestedThread.current = { projectId, taskId: requested };
    setSelectedTaskId(taskParam ?? requested);
    setThreadCollapsed(defaultThreadCollapsed(window.innerWidth));
    setSidebarOpen(false);
    setFilesPanelOpen(false);
    userClosedRef.current = false;
  }, [projectId, taskParam]);

  useEffect(() => {
    setFilesPanelOpen(filesTabParam);
  }, [projectId, filesTabParam]);

  // Deep link (`/project/:projectId/:threadId`): a task id opens its thread
  // once the link is resolved. Applied once per thread id: a later task-list
  // or link refresh must not re-open a thread the user closed or replace one
  // they opened since. A conversation id shows that conversation (ChatSection);
  // an unknown or foreign id shows "Thread not found".
  useEffect(() => {
    if (!threadId || linkView === null || linkView === "loading") return;
    const key = `${projectId}:${threadId}`;
    if (appliedLinkRef.current === key) return;
    appliedLinkRef.current = key;
    if (linkView !== "task") return;
    setFilesPanelOpen(false);
    setThreadCollapsed(false);
    setSelectedTaskId(threadId);
  }, [projectId, threadId, linkView]);

  const closeThread = () => {
    userClosedRef.current = true;
    setSelectedTaskId(null);
    setFilesPanelOpen(false);
    // A deep-linked thread is the main view: closing it returns to the project chat.
    if (deepLinked) router.replace(`/project/${projectId}`);
  };

  const openFilesPanel = useCallback(() => setFilesPanelOpen(true), []);
  const closeFilesPanel = useCallback(() => setFilesPanelOpen(false), []);
  const value: WorkspaceContextValue = {
    projectId,
    agents: agents as Agent[] | undefined,
    tasks: tasks as Task[] | undefined,
    selectedTaskId,
    threadCollapsed,
    filesPanelOpen,
    highlightAgentId,
    selectTask: (taskId: string) => {
      userClosedRef.current = false;
      setFilesPanelOpen(false);
      setSelectedTaskId(taskId);
      setThreadCollapsed(defaultThreadCollapsed(window.innerWidth));
    },
    toggleThread: () => setThreadCollapsed((collapsed) => !collapsed),
    closeThread,
    openFilesPanel,
    closeFilesPanel,
    openAgent,
    deleteTask,
    openSidebar: () => setSidebarOpen(true),
    linkedConversationId: linkView === "conversation" && threadId ? threadId : null,
    linkedConversationClosed: linkView === "conversation" && link?.status !== "active",
  };

  const thread = selectedTaskId ? (
    <TaskThreadPanel
      key={selectedTaskId}
      taskId={selectedTaskId}
      collapsed={isDesktop && threadCollapsed}
      panelWidth={panelWidth}
      panelMaxWidth={panelMaxWidth}
      fullScreen={!isDesktop || deepLinked}
      onPanelWidthChange={setPanelWidth}
      onToggle={() => setThreadCollapsed((collapsed) => !collapsed)}
      onClose={closeThread}
    />
  ) : null;

  const filesPanel = filesPanelOpen && project ? (
    <ProjectFilesPanel
      project={project}
      panelWidth={panelWidth}
      panelMaxWidth={panelMaxWidth}
      fullScreen={!isDesktop}
      onPanelWidthChange={setPanelWidth}
      onClose={closeFilesPanel}
    />
  ) : null;
  const rightPanel = filesPanel ?? thread;

  return (
    <WorkspaceProvider value={value}>
      <div className="h-dvh overflow-hidden bg-panel text-ink">
        <div className="flex h-full min-h-0 overflow-hidden">
        <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden max-[979px]:flex-col">
          <ConfirmDialog
            request={confirmReq}
            pending={confirmPending}
            onCancel={() => setConfirmReq(null)}
            onConfirm={() => confirmReq?.onOk()}
          />
          <Sidebar
            projectId={projectId}
            drawerOpen={sidebarOpen}
            onCloseDrawer={() => setSidebarOpen(false)}
            onSelectProject={() => setSidebarOpen(false)}
          />
          {linkView === "not_found" ? (
            <ThreadNotFound projectId={projectId} />
          ) : deepLinked && isDesktop ? (
            // A deep-linked thread replaces the project chat as the main view.
            // Phones keep the chat and show the thread as a full-screen sheet.
            <main className="min-h-0 min-w-0 flex-1 overflow-hidden bg-panel">
              {thread}
            </main>
          ) : project ? (
            children
          ) : (
            // Child queries assert project access and would throw for a
            // deleted project; render them only once it is known to exist.
            <main className="min-h-0 min-w-0 flex-1 bg-panel px-5 py-6" aria-busy="true">
              <SectionLoading />
            </main>
          )}
          {isDesktop ? (
            !deepLinked && project && (
              <motion.div
                animate={{ width: filesPanelOpen ? panelWidth : selectedTaskId ? (threadCollapsed ? 44 : panelWidth) : 0 }}
                transition={{ duration: 0.24, ease: [0.32, 0.72, 0, 1] }}
                className="h-full min-h-0 shrink-0 overflow-hidden"
              >
                <AnimatePresence initial={false}>{rightPanel}</AnimatePresence>
              </motion.div>
            )
          ) : (
            <AnimatePresence>
              {rightPanel && project && (
                <motion.div
                  key={filesPanelOpen ? "files-sheet" : "thread-sheet"}
                  initial={{ opacity: 0, y: 24 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 24 }}
                  transition={{ duration: 0.22, ease: [0.32, 0.72, 0, 1] }}
                  className="fixed inset-0 z-40 flex flex-col bg-panel"
                  role="dialog"
                  aria-modal="true"
                  aria-label={filesPanelOpen ? "Project files" : "Task thread"}
                >
                  {rightPanel}
                </motion.div>
              )}
            </AnimatePresence>
          )}
        </div>
        </div>
      </div>
    </WorkspaceProvider>
  );
}

export default WorkspaceShell;
