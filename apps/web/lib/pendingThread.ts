/**
 * One-shot hand-off for thread links.
 *
 * Some surfaces (⌘K, Needs you, Inbox, the home feed) link to the project page
 * and record the thread they want here. The workspace shell takes it once, on
 * its project, and replaces the page with that thread's own URL
 * (`threadPath`), so the address bar ends up naming what is open.
 */
let pending: { projectId: string; taskId: string } | null = null;

/** Remember the thread a `/project/:projectId` link should open. */
export function requestThread(projectId: string, taskId: string): void {
  pending = { projectId, taskId };
}

/** Take the request for this project, if any. One shot: consuming clears it. */
export function takeRequestedThread(projectId: string): string | null {
  if (!pending || pending.projectId !== projectId) return null;
  const { taskId } = pending;
  pending = null;
  return taskId;
}
