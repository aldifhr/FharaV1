import WorkspaceShell from "@/app/WorkspaceClient";
import TaskBoard from "@/components/tasks/TaskBoard";
import { useParams } from "@/lib/spaRouter";

/**
 * Central task management for the project (`/project/:projectId/tasks`): the
 * overview, the board and the list, with the thread list still in the
 * navigation column so the work and the discussion stay one workspace.
 */
export default function ProjectTasksPage() {
  const { projectId } = useParams<{ projectId: string }>();
  return (
    <WorkspaceShell projectId={projectId}>
      <TaskBoard projectId={projectId} />
    </WorkspaceShell>
  );
}
