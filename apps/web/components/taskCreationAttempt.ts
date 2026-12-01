export interface TaskCreationAttempt {
  projectId: string;
  command: string;
  idempotencyKey: string;
}

export function taskCreationAttempt(
  current: TaskCreationAttempt | null,
  projectId: string,
  command: string
): TaskCreationAttempt {
  if (current?.projectId === projectId && current.command === command) return current;
  return { projectId, command, idempotencyKey: crypto.randomUUID() };
}
