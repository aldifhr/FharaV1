import WorkspaceShell from "@/app/WorkspaceClient";
import ThreadMain from "@/components/thread/ThreadMain";
import { useParams } from "@/lib/spaRouter";

/**
 * One thread at its own URL (`/project/:projectId/thread/:threadId`). A task
 * opens its thread, a project conversation opens that conversation; an id that
 * names nothing in this project renders "Thread not found".
 */
export default function ProjectThreadPage() {
  const { projectId, threadId } = useParams<{ projectId: string; threadId: string }>();
  return (
    <WorkspaceShell projectId={projectId} threadId={threadId}>
      <ThreadMain projectId={projectId} />
    </WorkspaceShell>
  );
}
