import WorkspaceShell from "@/app/WorkspaceClient";
import ThreadMain from "@/components/thread/ThreadMain";
import { useParams } from "@/lib/spaRouter";

/**
 * A project's thread workspace at its own URL (`/project/:projectId`): the
 * thread list in the navigation column, and the selected thread's agents,
 * execution, files, approvals and completion beside it. A thread also has its
 * own address (`/project/:projectId/thread/:threadId`).
 */
export default function ProjectPage() {
  const { projectId } = useParams<{ projectId: string }>();
  return (
    <WorkspaceShell projectId={projectId}>
      <ThreadMain projectId={projectId} />
    </WorkspaceShell>
  );
}
