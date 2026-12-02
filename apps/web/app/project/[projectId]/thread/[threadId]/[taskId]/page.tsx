import WorkspaceShell from "@/app/WorkspaceClient";
import ThreadMain from "@/components/thread/ThreadMain";
import { useParams } from "@/lib/spaRouter";

/**
 * One task inside its thread
 * (`/project/:projectId/thread/:threadId/:taskId`), which is where a task
 * started in a conversation opens: the thread it belongs to, then the task. A
 * task id that names nothing in this project renders "Thread not found".
 */
export default function ProjectTaskPage() {
  const { projectId, threadId, taskId } = useParams<{ projectId: string; threadId: string; taskId: string }>();
  return (
    <WorkspaceShell projectId={projectId} threadId={threadId} taskId={taskId}>
      <ThreadMain projectId={projectId} />
    </WorkspaceShell>
  );
}
