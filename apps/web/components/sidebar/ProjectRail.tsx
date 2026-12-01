
import { Plus } from "lucide-react";
import { useQuery } from "@fhara/runtime/react";
import { api } from "@fhara/runtime/api";
import { projectHref } from "@/lib/threadTree";
import ProjectAvatar, { projectTileSurface } from "../shell/ProjectAvatar";
import QueryBoundary from "../shell/QueryBoundary";
import { RailItem } from "./SidebarNav";

type ProjectRow = { _id: string; name: string };
type Counts = Record<string, { open: number; needsYou: number }>;

type TilesProps = {
  projects: ProjectRow[] | undefined;
  counts?: Counts;
  currentId?: string;
  onSelect?: (id: string) => void;
  onNavigate?: () => void;
};

/**
 * The rail is the project switcher: one tile per project, in the order the
 * projects query returns them, with the number of things waiting for the user
 * in that project. The open project keeps a brand bar on the rail's edge.
 */
function Tiles({ projects, counts, currentId, onSelect, onNavigate }: TilesProps) {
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
          <div key={project._id} className="relative flex w-full shrink-0 justify-center">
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
  const tiles = { projects, currentId, onSelect, onNavigate };
  return (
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
  );
}
