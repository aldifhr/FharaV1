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

type ExistingMessageSource = {
  replyToMessageId?: string;
  card?: {
    kind?: string;
    data?: { taskId?: string };
  } | null;
};

export function assignmentCardFromTask(
  task: TaskAssignmentSource | null | undefined,
  agents: readonly AgentAssignmentSource[],
  messages: readonly ExistingMessageSource[] = [],
  sourceMessageId?: string,
): { kind: "assignment"; data: AssignmentCardData } | null {
  if (!task) return null;
  if (
    messages.some(
      (message) =>
        message.card?.kind === "assignment" &&
        (String(message.card.data?.taskId ?? "") === String(task._id) ||
          (sourceMessageId !== undefined && message.replyToMessageId === sourceMessageId)),
    )
  ) {
    return null;
  }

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
