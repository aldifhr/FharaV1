
import { usePathname, useSearchParams } from "@/lib/spaRouter";
import { useCallback, useEffect, useState } from "react";
import { useQuery } from "@fhara/runtime/react";
import { Menu, Settings as SettingsIcon, X } from "lucide-react";
import { api } from "@fhara/runtime/api";
import CommandMenu from "./CommandMenu";
import { useNewProject } from "./NewProject";
import { useSettings } from "./Settings";
import { RailItem } from "./sidebar/SidebarNav";
import ProjectRail from "./sidebar/ProjectRail";
import WorkspaceNav from "./sidebar/WorkspaceNav";
import { Logo, SearchBox, SidebarHeader, useShellChords } from "./sidebar/SidebarChrome";
import { useOptionalWorkspace } from "@/app/WorkspaceContext";
import { sidebarScope } from "@/lib/sidebarScope";

export default function Sidebar({
  projectId,
  onSelectProject,
  drawerOpen: drawerOpenProp,
  onCloseDrawer: onCloseDrawerProp,
  mobile = "drawer",
}: {
  projectId?: string;
  onSelectProject?: (id: string) => void;
  drawerOpen?: boolean;
  onCloseDrawer?: () => void;
  mobile?: "drawer" | "inline";
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { openNewProject } = useNewProject();
  const { openSettings } = useSettings();
  const workspace = useOptionalWorkspace();
  const agents = useQuery(api.agents.list, {}) as { _id: string }[] | undefined;
  const projects = useQuery(api.projects.list, {}) as { _id: string; name: string }[] | undefined;

  const { scope, projectId: scopedProjectId } = sidebarScope({
    pathname,
    queryProjectId: searchParams.get("project"),
    projectId,
  });
  const currentProject = (projects ?? []).find((project) => project._id === scopedProjectId);

  const ownsDrawer = !onCloseDrawerProp;
  const [ownDrawerOpen, setOwnDrawerOpen] = useState(false);
  const drawerOpen = ownsDrawer ? ownDrawerOpen : Boolean(drawerOpenProp);
  const closeDrawer = useCallback(() => (ownsDrawer ? setOwnDrawerOpen(false) : onCloseDrawerProp?.()), [ownsDrawer, onCloseDrawerProp]);
  const isDrawer = mobile === "drawer";

  const [commandOpen, setCommandOpen] = useState(false);

  const openCommand = useCallback(() => setCommandOpen(true), []);
  const openShellSettings = useCallback(() => openSettings(scopedProjectId), [openSettings, scopedProjectId]);
  const chord = useShellChords(openCommand, openShellSettings);

  useEffect(() => setOwnDrawerOpen(false), [pathname]);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closeDrawer();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [drawerOpen, closeDrawer]);

  // The subtitle names the scope: one combined view on the Overview, a
  // project filter when one is selected, or the project's team in a workspace.
  const teamMeta = agents === undefined ? undefined : `${agents.length} ${agents.length === 1 ? "teammate" : "teammates"}`;
  const headerMeta =
    scope === "project"
      ? teamMeta
      : currentProject
        ? `Filtered to ${currentProject.name}`
        : "All projects · one view";
  const base = "flex h-full w-sidebar shrink-0 flex-col border-r border-line bg-panel text-ink";
  const asideClass =
    mobile === "inline"
      ? `${base} flex max-[979px]:h-auto max-[979px]:w-full max-[979px]:border-r-0`
      : `${base} flex max-[979px]:fixed max-[979px]:inset-y-0 max-[979px]:left-0 max-[979px]:z-50 max-[979px]:w-[min(86vw,320px)] max-[979px]:shadow-pop max-[979px]:pt-[env(safe-area-inset-top)] ${drawerOpen ? "" : "max-[979px]:hidden"}`;

  return (
    <>
      <CommandMenu open={commandOpen} onClose={() => setCommandOpen(false)} projectId={scopedProjectId} />

      {/* The rail is the project switcher: one tile per project, and the open
          one keeps a brand bar on the rail's edge. */}
      <aside
        aria-label="Projects"
        className="flex h-full w-sidebar-rail shrink-0 flex-col items-center border-r border-line bg-panel-2 pt-4 max-[979px]:hidden"
      >
        {/* This top tile is the only Overview entry; the rest are projects.
            When a project filter is on, that project's tile takes the active bar. */}
        <Logo onNavigate={closeDrawer} />
        <span aria-hidden="true" className="my-3 h-px w-8 shrink-0 bg-line" />
        <ProjectRail
          projects={projects}
          currentId={scopedProjectId}
          onSelect={(id) => {
            onSelectProject?.(id);
            if (workspace?.projectId === id) workspace.closeThread();
          }}
          onAdd={openNewProject}
          onNavigate={closeDrawer}
        />
        <div className="mt-auto flex w-full shrink-0 flex-col items-center border-t border-line py-2">
          <RailItem icon={SettingsIcon} label="Settings" onClick={openShellSettings} />
        </div>
      </aside>

      {isDrawer && ownsDrawer && (
        <div className="flex h-14 shrink-0 items-center gap-2 border-b border-line bg-panel px-3 pt-[env(safe-area-inset-top)] min-[980px]:hidden">
          <button
            type="button"
            onClick={() => setOwnDrawerOpen(true)}
            aria-label="Open menu"
            className="flex h-10 w-10 items-center justify-center rounded-field text-ink-2 hover:bg-hover hover:text-ink"
          >
            <Menu size={19} strokeWidth={1.7} />
          </button>
          <Logo onNavigate={closeDrawer} />
          <span className="text-[14.5px] font-semibold tracking-[-0.025em]">Fhara</span>
          <div className="ml-auto w-40">
            <SearchBox chord={chord} onOpen={openCommand} />
          </div>
        </div>
      )}
      {isDrawer && drawerOpen && <div aria-hidden="true" onClick={closeDrawer} className="fixed inset-0 z-40 bg-scrim min-[980px]:hidden" />}
      <aside className={asideClass} aria-label="Navigation" {...(isDrawer && drawerOpen ? { role: "dialog", "aria-modal": true } : {})}>
        <div className="flex flex-col gap-3 px-3 pb-2 pt-4">
          <div className="flex items-center gap-1">
            <div className="min-w-0 flex-1">
              <SidebarHeader
                project={currentProject}
                scope={scope}
                meta={headerMeta}
                onNavigate={closeDrawer}
              />
            </div>
            {isDrawer && drawerOpen && (
              <button type="button" onClick={closeDrawer} aria-label="Close menu" className="flex h-9 w-9 items-center justify-center rounded-field text-ink-2 hover:bg-hover hover:text-ink min-[980px]:hidden">
                <X size={18} />
              </button>
            )}
          </div>
          <SearchBox chord={chord} onOpen={openCommand} />
        </div>

        <nav aria-label="Workspace" className="shell-scroll flex min-h-0 flex-1 flex-col overflow-y-auto px-3 pb-5 pt-1">
          <WorkspaceNav pathname={pathname} projectId={scopedProjectId} tab={searchParams.get("tab")} onNavigate={closeDrawer} />
        </nav>
      </aside>
    </>
  );
}
