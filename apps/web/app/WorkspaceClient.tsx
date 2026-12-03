import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter, useSearchParams } from "@/lib/spaRouter";
import Sidebar from "@/components/Sidebar";
import { useQuery } from "convex/react";
import { api } from "../../api/functions/_generated/api";
import { projectHref, threadPath, threadTarget, type ThreadLink } from "@/lib/threadTree";
import { takeRequestedThread } from "@/lib/pendingThread";
import ThreadList from "@/components/thread/ThreadList";
import ThreadNotFound from "@/components/shell/ThreadNotFound";
import {
  SectionLoading,
  WorkspaceProvider,
  type Agent,
  type SelectedThread,
  type WorkspaceContextValue,
} from "./WorkspaceContext";

/** The same thread, by both ids: a selection carries a task, a conversation, or both. */
function sameThread(
  a: SelectedThread | null,
  b: { taskId: string | null; conversationId: string | null } | null
): boolean {
  return (a?.taskId ?? null) === (b?.taskId ?? null) && (a?.conversationId ?? null) === (b?.conversationId ?? null);
}

/**
 * The project workspace shell: the project rail, the navigation column (which
 * holds the thread list), and the thread the address names. Every thread — a
 * task's thread or the project's own conversation — opens in the same main
 * area, so there is one place to read what the agents did and one place to
 * answer them.
 *
 * A thread has its own URL (`/project/:projectId/thread/:threadId`), and a task
 * inside it one segment more (`/project/:projectId/thread/:threadId/:taskId`),
 * so what is open can be copied, reloaded and read from the address bar.
 */
function WorkspaceShell({
  projectId,
  threadId,
  taskId,
  children,
}: {
  projectId: string;
  /** Thread span of the URL (`/thread/:threadId`): a task, or a conversation. */
  threadId?: string;
  /** Task span of the URL (`/thread/:threadId/:taskId`): the task inside that thread. */
  taskId?: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  // `/project/:projectId?task=:taskId` is the link older surfaces made; it
  // names a task, which is the thread it opens.
  const taskParam = searchParams.get("task");
  const composeRequested = searchParams.get("compose") === "1";
  const linkId = threadId ?? taskParam ?? undefined;
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [selectedThread, setSelectedThread] = useState<SelectedThread | null>(null);
  // A link that recorded the thread it wants (lib/pendingThread.ts) hands it
  // over once, on the project page.
  const handedOff = useRef(false);

  // `projects.get` returns null for a deleted project or a malformed id.
  const project = useQuery(api.projects.get, { projectId });
  const allAgents = useQuery(api.agents.list, {});
  const projectAgentIds = project?.agentIds;
  const agents = projectAgentIds
    ? allAgents?.filter((agent) => projectAgentIds.includes(agent._id))
    : allAgents;
  // What the address names in this project: the thread span, and — for
  // `/thread/:threadId/:taskId` — the task inside it.
  const gone = project === null;
  const link = useQuery(
    api.threads.resolveLink,
    project && linkId ? { projectId: project._id, threadId: linkId } : "skip"
  ) as ThreadLink | undefined;
  const taskLink = useQuery(
    api.threads.resolveLink,
    project && taskId ? { projectId: project._id, threadId: taskId } : "skip"
  ) as ThreadLink | undefined;
  const target = useMemo(
    () => threadTarget(projectId, { threadId: linkId, taskId }, gone ? null : link, gone ? null : taskLink),
    [projectId, linkId, taskId, gone, link, taskLink]
  );

  useEffect(() => {
    if (project === null) router.replace("/");
  }, [project, router]);

  // A ⌘K / needs-you / inbox link points at the project page and records the
  // thread it wants; that thread's own URL replaces the page once.
  useEffect(() => {
    const requested = takeRequestedThread(projectId);
    if (!requested) return;
    handedOff.current = true;
    const thread = { taskId: requested, conversationId: null };
    setSelectedThread(thread);
    router.replace(threadPath(projectId, thread));
  }, [projectId, router]);

  // The address bar decides which thread is open, so a shared link, a reload
  // and the sidebar's own click all end on the same thread.
  useEffect(() => {
    // A hand-off covers the project page for this pass only: its own URL is
    // about to replace the address.
    const handed = handedOff.current;
    handedOff.current = false;
    if (!linkId) {
      if (!handed) setSelectedThread(null);
      return;
    }
    if (target.view !== "found") return;
    setSelectedThread((current) => (sameThread(current, target.selected) ? current : target.selected));
  }, [linkId, target]);

  useEffect(() => {
    setSidebarOpen(false);
  }, [projectId, taskParam]);

  // Picking a thread writes its own URL, so what is open can be copied or
  // reloaded. An address that already names it is left alone, so clicking the
  // open thread adds nothing to the history.
  const selectThread = useCallback(
    (thread: SelectedThread | null) => {
      setSelectedThread(thread);
      if (target.view === "found" && sameThread(target.selected, thread)) return;
      router.push(thread ? threadPath(projectId, thread) : projectHref(projectId));
    },
    [projectId, router, target]
  );

  const value: WorkspaceContextValue = {
    projectId,
    agents: agents as Agent[] | undefined,
    openSidebar: () => setSidebarOpen(true),
    selectedThread,
    selectThread,
  };

  return (
    <WorkspaceProvider value={value}>
      <div className="h-dvh overflow-hidden bg-panel text-ink">
        <div className="flex h-full min-h-0 overflow-hidden">
          <Sidebar
            projectId={projectId}
            drawerOpen={sidebarOpen}
            onCloseDrawer={() => setSidebarOpen(false)}
            onSelectProject={() => setSidebarOpen(false)}
            threads={
              project ? (
                <ThreadList
                  projectId={projectId}
                  selected={selectedThread}
                  onNavigate={() => setSidebarOpen(false)}
                  onSelect={selectThread}
                  onRemoved={(thread) => {
                    // The deleted thread cannot stay open: its rows are gone,
                    // and its URL no longer opens anything.
                    if (selectedThread && sameThread(selectedThread, thread)) router.push(projectHref(projectId));
                    setSelectedThread((current) => (sameThread(current, thread) ? null : current));
                  }}
                  composeRequested={composeRequested}
                />
              ) : undefined
            }
          />
          {target.view === "not_found" ? (
            <ThreadNotFound projectId={projectId} />
          ) : project ? (
            children
          ) : (
            // Child queries assert project access and would throw for a deleted
            // project; render them only once it is known to exist.
            <main className="min-h-0 min-w-0 flex-1 bg-panel px-5 py-6" aria-busy="true">
              <SectionLoading />
            </main>
          )}
        </div>
      </div>
    </WorkspaceProvider>
  );
}

export default WorkspaceShell;
