/**
 * What the confirm dialog says before a thread's delete (ConfirmDialog): a row
 * that opens a task is a task being deleted, together with the thread it runs
 * in; a row with no task is the project's own conversation. Deleting is
 * permanent, so the copy names what goes — under the name the sidebar shows —
 * and says that archiving keeps it instead.
 */
export function threadDeleteRequest(row: { taskId: string | null; title: string }): {
  title: string;
  message: string;
  confirmLabel: string;
} {
  const name = row.title.trim();
  const goes = "messages, execution history, file changes and approvals";
  if (row.taskId) {
    return {
      title: "Delete this task?",
      message: `${name ? `“${name}”` : "This task"} will be deleted with its thread, and everything in it: ${goes}. Archiving keeps it instead.`,
      confirmLabel: "Delete task",
    };
  }
  return {
    title: "Delete this thread?",
    message: `${name ? `“${name}”` : "This thread"} and everything in it — ${goes} — will be deleted. Archiving keeps it instead.`,
    confirmLabel: "Delete thread",
  };
}
