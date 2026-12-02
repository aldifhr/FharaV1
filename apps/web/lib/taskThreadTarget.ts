/**
 * Which task thread the chat header's menu opens from a conversation: the newest
 * open task this chat started, and when every task it started has already
 * closed, the newest of those — a finished task thread still reads its history.
 * The pick is pure, so tests/unit/taskThreadTarget.test.mjs runs it under
 * node:test, and nothing is started here: the panel opens the task's thread by
 * its id.
 */
import { isClosedStatus } from "./taskStatus";

export type TaskThreadRow = {
  _id: string;
  _creationTime: number;
  title: string;
  status: string;
  conversationId?: string | null;
};

/** The newest of `rows` by `_creationTime`; null for none. */
function newest<T extends TaskThreadRow>(rows: readonly T[]): T | null {
  let best: T | null = null;
  for (const row of rows) if (!best || row._creationTime > best._creationTime) best = row;
  return best;
}

/**
 * The task whose thread this conversation's header opens. A task with no
 * `conversationId` counts as this chat's own (the dock's rule too,
 * lib/taskDock.ts), so a task started before threads were recorded is still
 * reachable.
 */
export function taskThreadTarget<T extends TaskThreadRow>(
  tasks: readonly T[] | undefined,
  conversationId: string | null,
): T | null {
  const own = (tasks ?? []).filter(
    (task) => !conversationId || !task.conversationId || String(task.conversationId) === conversationId,
  );
  return newest(own.filter((task) => !isClosedStatus(task.status))) ?? newest(own);
}
