/**
 * The workspace panel's open tabs: "Files" is the project's explorer, "Diff" is
 * its folder against the last commit, "Thread" is the task thread of the task
 * this chat started, and "Browser" is the project's app in a real page with an
 * address bar. A tab closes from its own ×, the tab that takes its place becomes
 * active, and no tab left closes the panel — `null`, which keeps no tabs. A tab
 * opened after that starts a fresh panel, so a tab the person closed never comes
 * back with it. The bookkeeping is pure and unit tested
 * (tests/unit/workspaceTabs.test.mjs), so the chat panel only holds what they
 * return.
 */

export type WorkspaceTab = "files" | "diff" | "task" | "browser";

export type WorkspaceTabs = { open: WorkspaceTab[]; active: WorkspaceTab };

/** The order the tabs always read in, whichever one was opened last. */
const TAB_ORDER: WorkspaceTab[] = ["files", "diff", "task", "browser"];

function inTabOrder(open: WorkspaceTab[]): WorkspaceTab[] {
  return TAB_ORDER.filter((tab) => open.includes(tab));
}

/** The panel's first tabs: "Files" alone, the tab the chat header's menu opens. */
export const INITIAL_WORKSPACE_TABS: WorkspaceTabs = { open: ["files"], active: "files" };

/**
 * Opening a tab: one already open keeps its place, a new one joins in order.
 * With no panel open (`null`, every tab closed) it opens that tab alone, so a
 * tab closed earlier stays closed.
 */
export function openedWorkspaceTabs(tabs: WorkspaceTabs | null, next: WorkspaceTab): WorkspaceTabs {
  if (!tabs) return { open: [next], active: next };
  return { open: inTabOrder([...tabs.open, next]), active: next };
}

/**
 * Closing one tab: `null` for the last one, which closes the panel and leaves
 * no tab open; otherwise the tab that took its place becomes active, else the
 * one before it.
 */
export function closedWorkspaceTabs(tabs: WorkspaceTabs | null, closing: WorkspaceTab): WorkspaceTabs | null {
  if (!tabs) return null;
  const before = inTabOrder(tabs.open);
  const index = Math.max(0, before.indexOf(closing));
  const open = before.filter((tab) => tab !== closing);
  if (open.length === 0) return null;
  if (closing !== tabs.active) return { open, active: tabs.active };
  return { open, active: open[Math.min(index, open.length - 1)] };
}
