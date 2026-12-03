
import { useState, type MouseEvent as ReactMouseEvent } from "react";
import { Plus } from "lucide-react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../../api/functions/_generated/api";
import { projectHref } from "@/lib/threadTree";
import { useRouter } from "@/lib/spaRouter";
import ProjectAvatar, { projectTileSurface } from "../shell/ProjectAvatar";
import QueryBoundary from "../shell/QueryBoundary";
import ConfirmDialog from "../ConfirmDialog";
import ManageProjectModal from "../chat/ManageProjectModal";
import { useToast } from "../Toasts";
import { RailItem } from "./SidebarNav";
import ProjectTileMenu from "./ProjectTileMenu";

type ProjectRow = { _id: string; name: string };
type Counts = Record<string, { open: number; needsYou: number }>;

/** The tile a right-click opened, and where the pointer was. */
type OpenMenu = { project: ProjectRow; x: number; y: number };

type TilesProps = {
  projects: ProjectRow[] | undefined;
  counts?: Counts;
  currentId?: string;
  onSelect?: (id: string) => void;
  onNavigate?: () => void;
  onMenu?: (project: ProjectRow, event: ReactMouseEvent<HTMLDivElement>) => void;
};

/**
 * The rail is the project switcher: one tile per project, in the order the
 * projects query returns them, with the number of things waiting for the user
 * in that project. The open project keeps a brand bar on the rail's edge, and a
 * right-click on a tile opens that project's own actions.
 */
function Tiles({ projects, counts, currentId, onSelect, onNavigate, onMenu }: TilesProps) {
  if (projects === undefined) {
    return (
      <div aria-hidden="true" className="flex flex-col items-center gap-1 py-1">
        {[0, 1, 2].map((key) => (
          <span key={key} className="h-11 w-11 rounded-card bg-hover" />
        ))}
      </div>
    );
  }
  return (
    <>
      {projects.map((project) => {
        const active = currentId === project._id;
        const needsYou = counts?.[project._id]?.needsYou ?? 0;
        return (
          <div
            key={project._id}
            className="relative flex w-full shrink-0 justify-center"
            onContextMenu={(event) => onMenu?.(project, event)}
          >
            {active && (
              <span aria-hidden="true" className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-brand" />
            )}
            <RailItem
              variant="tile"
              tile={<ProjectAvatar name={project.name} size={26} />}
              surfaceClass={projectTileSurface(project.name, active)}
              label={needsYou ? `${project.name} (${needsYou} need you)` : project.name}
              href={projectHref(project._id)}
              active={active}
              badge={needsYou}
              onClick={() => {
                onSelect?.(project._id);
                onNavigate?.();
              }}
            />
          </div>
        );
      })}
    </>
  );
}

function TilesWithCounts(props: TilesProps) {
  const counts = useQuery(api.shell.projectCounts, {}) as Counts | undefined;
  return <Tiles {...props} counts={counts} />;
}

export default function ProjectRail({
  projects,
  currentId,
  onSelect,
  onAdd,
  onNavigate,
}: {
  projects: ProjectRow[] | undefined;
  currentId?: string;
  onSelect?: (id: string) => void;
  onAdd: () => void;
  onNavigate?: () => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const removeProject = useMutation(api.projects.remove);
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  const [manageId, setManageId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<ProjectRow | null>(null);
  const [pending, setPending] = useState(false);
  // The manage dialog edits the project's own settings, so it reads the project
  // itself; nothing is queried until a tile's menu opens it.
  const managed = useQuery(api.projects.get, manageId ? { projectId: manageId as never } : "skip");

  const openMenu = (project: ProjectRow, event: ReactMouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    setMenu({ project, x: event.clientX, y: event.clientY });
  };

  async function confirmDelete() {
    if (!deleting) return;
    const project = deleting;
    setPending(true);
    try {
      await removeProject({ projectId: project._id as never });
      setDeleting(null);
      toast("success", "Project deleted", project.name);
      // The open project's page has nothing left to show once it is gone.
      if (currentId === project._id) {
        onNavigate?.();
        router.push("/");
      }
    } catch (err) {
      toast("error", "Couldn't delete the project", err instanceof Error ? err.message : "Please try again.");
    } finally {
      setPending(false);
    }
  }

  const tiles = { projects, currentId, onSelect, onNavigate, onMenu: openMenu };
  return (
    <>
      <div className="shell-scroll flex min-h-0 w-full flex-1 flex-col items-center gap-1 overflow-y-auto pb-2">
        <QueryBoundary fallback={<Tiles {...tiles} />}>
          <TilesWithCounts {...tiles} />
        </QueryBoundary>
        <RailItem
          icon={Plus}
          label="New project"
          onClick={() => {
            onNavigate?.();
            onAdd();
          }}
        />
      </div>
      {menu && (
        <ProjectTileMenu
          name={menu.project.name}
          x={menu.x}
          y={menu.y}
          onManage={() => {
            setManageId(menu.project._id);
            setMenu(null);
          }}
          onDelete={() => {
            setDeleting(menu.project);
            setMenu(null);
          }}
          onClose={() => setMenu(null)}
        />
      )}
      {manageId && managed && (
        <ManageProjectModal projectId={manageId} project={managed} onClose={() => setManageId(null)} />
      )}
      <ConfirmDialog
        request={
          deleting
            ? {
                title: `Delete ${deleting.name}?`,
                message: "Its tasks, chat, approvals and history are deleted. The folder on disk is kept.",
                confirmLabel: "Delete project",
              }
            : null
        }
        pending={pending}
        onCancel={() => setDeleting(null)}
        onConfirm={() => void confirmDelete()}
      />
    </>
  );
}
