/**
 * Which navigation row the address lights. Home is the project's thread list
 * (`/project/:projectId`, or the combined Overview on `/`); a thread has an
 * address of its own (`/project/:projectId/thread/…`) and the thread list
 * highlights that row, so opening one leaves Home unlit — otherwise the thread
 * row and Home read as active at the same time.
 *
 * Pure on purpose (unit tested in tests/unit/sidebarActiveRow.test.mjs).
 */
import { projectHref } from "./threadTree";

export function homeRowActive({
  pathname,
  projectId,
  threadOpen,
}: {
  pathname: string;
  projectId?: string;
  /** A thread is open: its own row in the list is the lit one. */
  threadOpen: boolean;
}): boolean {
  if (!projectId) return pathname === "/";
  // A `?task=` link or a hand-off renders a thread on the project page before
  // its own address replaces it, so the open thread keeps Home unlit there too.
  return !threadOpen && pathname === projectHref(projectId);
}
