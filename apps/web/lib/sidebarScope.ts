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
