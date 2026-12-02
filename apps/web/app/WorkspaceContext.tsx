import { createContext, useContext, type ReactNode } from "react";

export type Agent = {
  _id: string;
  name: string;
  role: string;
  /** Persisted agent status; stale — prefer the execution lease. */
  status: string;
  llmModel?: string;
  llmProvider?: string;
  llmApiKeyConfigured?: boolean;
  avatarParams?: any;
};

/** Which thread the workspace has open: a task's thread, or a conversation. */
export type SelectedThread = { taskId: string | null; conversationId: string | null };

/**
 * What a surface inside the project workspace needs from the shell: the project,
 * its team, the phone drawer and the thread the sidebar has selected. Threads
 * themselves come from `api.threads.list` (the shell) — never from here.
 */
export interface WorkspaceContextValue {
  projectId: string;
  agents: Agent[] | undefined;
  /** Open the project/team sidebar (a drawer below 980px). */
  openSidebar: () => void;
  /** The thread the navigation column opened; null = none. */
  selectedThread: SelectedThread | null;
  /** Open a thread (a task, a conversation), or `null` to clear it. */
  selectThread: (thread: SelectedThread | null) => void;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({
  value,
  children,
}: {
  value: WorkspaceContextValue;
  children: ReactNode;
}) {
  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

/** The workspace context when rendered inside a project, else null. */
export function useOptionalWorkspace(): WorkspaceContextValue | null {
  return useContext(WorkspaceContext);
}

export function useWorkspace(): WorkspaceContextValue {
  const context = useContext(WorkspaceContext);
  if (!context) throw new Error("useWorkspace must be used within WorkspaceProvider");
  return context;
}

export function SectionLoading({ rows = 3 }: { rows?: number }) {
  return (
    <div className="mt-6 space-y-3" role="status" aria-label="Loading">
      <span className="sr-only">Loading…</span>
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="rounded-xl border border-line p-4">
          <Skeleton className="h-4 w-2/5" />
          <Skeleton className="mt-3 h-3 w-4/5" />
          <Skeleton className="mt-2 h-3 w-3/5" />
        </div>
      ))}
    </div>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <span aria-hidden="true" className={`block animate-pulse rounded-md bg-hover ${className}`} />;
}
