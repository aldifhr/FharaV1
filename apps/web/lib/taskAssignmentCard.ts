import type { AssignmentCardData } from "@/api/functions/cardTypes";

type TaskAssignmentSource = {
  _id: string;
  title?: string;
  command?: string;
  assignedAgentIds?: string[];
};

type AgentAssignmentSource = {
  _id: string;
  name: string;
  role: string;
};

export function assignmentCardFromTask(
  task: TaskAssignmentSource | null | undefined,
  agents: readonly AgentAssignmentSource[],
): { kind: "assignment"; data: AssignmentCardData } | null {
  if (!task) return null;

  const assignees = (task.assignedAgentIds ?? []).flatMap((agentId) => {
    const agent = agents.find((candidate) => candidate._id === agentId);
    return agent ? [{ agentId, name: agent.name, role: agent.role }] : [];
  });

  return {
    kind: "assignment",
    data: {
      taskId: task._id,
      title: task.title ?? task.command ?? "Task",
      assignees,
    },
  };
}
