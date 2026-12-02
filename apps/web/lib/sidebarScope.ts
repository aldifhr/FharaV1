/**
 * The sidebar has two scopes: the Overview, where every project is combined
 * into one view, and a project workspace. `?project=` narrows any other page
 * (Overview, Inbox, Runs, …) to the selected project, so the sidebar follows
 * the same filter the content shows. On a workspace route the route's project
 * wins over a stale query param.
 */
export type SidebarScope = "overview" | "project";

export function sidebarScope({
  pathname,
  queryProjectId,
  projectId,
}: {
  pathname: string;
  queryProjectId?: string | null;
  projectId?: string;
}): { scope: SidebarScope; projectId?: string } {
  const isProjectView = pathname.startsWith("/project/") || pathname.startsWith("/workspace/");
  const scopedProjectId = (isProjectView ? projectId : queryProjectId ?? projectId) || undefined;
  return { scope: isProjectView ? "project" : "overview", projectId: scopedProjectId };
}

/**
 * The project whose threads the navigation column lists. The workspace passes
 * its own list (`threads`), wired to the thread it has open; every other page
 * that has a project in scope lists that project's threads too, so moving to the
 * inbox, a run or the board never hides the column. The combined Overview has
 * no project, so it lists none.
 */
export function sidebarThreadsProject({
  scopedProjectId,
  workspaceList,
}: {
  scopedProjectId?: string;
  workspaceList: boolean;
}): string | undefined {
  return workspaceList ? undefined : scopedProjectId;
}
