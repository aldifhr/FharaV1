/**
 * Pure helpers for the workspace panel's Diff tab: a project's folder against
 * its last commit. `/api/project-diff` reports words, the panel renders them,
 * and the marks, words, order and summary are unit tested directly
 * (tests/unit/workspaceDiff.test.mjs) so the panel stays thin.
 */

/** The change words `/api/project-diff` reports for one path. */
export type WorkspaceChangeStatus =
  | "modified"
  | "added"
  | "deleted"
  | "renamed"
  | "untracked"
  | "conflicted"
  | "changed";

export type WorkspaceChange = { path: string; status: WorkspaceChangeStatus };

const MARKS: Record<WorkspaceChangeStatus, string> = {
  modified: "M",
  added: "A",
  deleted: "D",
  renamed: "R",
  untracked: "U",
  conflicted: "!",
  changed: "·",
};

const WORDS: Record<WorkspaceChangeStatus, string> = {
  modified: "modified",
  added: "new",
  deleted: "deleted",
  renamed: "renamed",
  untracked: "new",
  conflicted: "conflict",
  changed: "changed",
};

/** git's two-letter porcelain status (" M", "??", "R ", "UU") → the change word. */
export function statusOfCode(code: string): WorkspaceChangeStatus {
  if (code === "??") return "untracked";
  const letters = `${code.slice(0, 1)}${code.slice(1, 2)}`;
  if (letters.includes("U")) return "conflicted";
  if (letters.includes("R")) return "renamed";
  if (letters.includes("A") || letters.includes("C")) return "added";
  if (letters.includes("D")) return "deleted";
  if (letters.includes("M")) return "modified";
  return "changed";
}

/** A request's `filePath` as a workspace-relative path, or "" when it is unusable. */
export function relativeWorkspacePath(value: string): string {
  let trimmed = value.trim();
  while (trimmed.startsWith("/") || trimmed.startsWith("\\")) trimmed = trimmed.slice(1);
  if (!trimmed || trimmed.includes("\0")) return "";
  return trimmed;
}

/** One-letter mark for the changed-file list (M, A, D, R, U, ! or ·). */
export function changeMark(status: string): string {
  return MARKS[status as WorkspaceChangeStatus] ?? MARKS.changed;
}

/** The word beside the path: "modified", "new", "conflict", … */
export function changeWord(status: string): string {
  return WORDS[status as WorkspaceChangeStatus] ?? WORDS.changed;
}

/** DiffCard's change type for a change word (a conflict reads as a modification). */
export function diffTypeFor(status: string): "new" | "modified" | "deleted" {
  if (status === "added" || status === "untracked") return "new";
  if (status === "deleted") return "deleted";
  return "modified";
}

/** Files in path order, so the list does not jump between reloads. */
export function sortChanges<T extends { path: string }>(changes: ReadonlyArray<T>): T[] {
  return [...changes].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** "3 changed files", and the empty case, for the list header. */
export function changesSummary(count: number): string {
  if (count === 0) return "No changes against the last commit";
  return `${count} changed ${count === 1 ? "file" : "files"}`;
}
