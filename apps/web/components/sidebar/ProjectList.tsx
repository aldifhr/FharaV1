
import { Link } from "@/lib/spaRouter";
import { useState } from "react";
import { useQuery } from "@fhara/runtime/react";
import { Trash2 } from "lucide-react";
import { api } from "@fhara/runtime/api";
import ProjectAvatar from "../shell/ProjectAvatar";
import QueryBoundary from "../shell/QueryBoundary";
import { SectionToggle } from "./SectionToggle";

type ProjectRow = { _id: string; name: string };
type Counts = Record<string, { open: number; needsYou: number }>;

const SHOWN = 7;

function ProjectRows({
  projects,
  counts,
  currentId,
  onSelect,
  onRemove,
}: {
  projects: ProjectRow[];
  counts?: Counts;
  currentId?: string;
  onSelect?: (id: string) => void;
  onRemove: (project: ProjectRow) => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? projects : projects.slice(0, SHOWN);
  return (
    <>
      <ul className="mt-0.5 space-y-px">
        {shown.map((p) => {
          const selected = currentId === p._id;
          const c = counts?.[p._id];
          return (
            <li key={p._id} className={`group relative flex items-center rounded-field transition-colors ${selected ? "bg-hover" : "hover:bg-hover"}`}>
              <Link
                href={`/project/${p._id}`}
                onClick={() => onSelect?.(p._id)}
                aria-current={selected ? "page" : undefined}
                className="flex h-8 min-w-0 flex-1 items-center gap-2.5 rounded-field px-1.5 outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
              >
                <ProjectAvatar name={p.name} size={22} />
                <span className={`min-w-0 flex-1 truncate text-[13px] ${selected ? "font-medium text-ink" : "text-ink-2"}`}>{p.name}</span>
                {c && c.open + c.needsYou > 0 && (
                  <span
                    title={`${c.open} in flight${c.needsYou ? ` · ${c.needsYou} need you` : ""}`}
                    className={`shrink-0 font-mono text-[12px] tabular-nums group-hover:opacity-0 [@media(hover:none)]:group-hover:opacity-100 ${
                      c.needsYou ? "text-warn" : "text-ink-3"
                    }`}
                  >
                    {c.needsYou || c.open}
                  </span>
                )}
              </Link>
              <button
                type="button"
                onClick={() => onRemove(p)}
                aria-label={`Delete ${p.name}`}
                title="Delete project"
                className="absolute right-1.5 hidden h-6 w-6 items-center justify-center rounded-[5px] text-ink-3 outline-none hover:bg-danger/10 hover:text-danger focus-visible:flex focus-visible:ring-2 focus-visible:ring-danger/40 group-hover:flex dark:hover:bg-danger/15 [@media(hover:none)]:hidden"
              >
                <Trash2 size={13} />
              </button>
            </li>
          );
        })}
      </ul>
      {projects.length > SHOWN && (
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          className="mt-0.5 flex h-8 w-full items-center gap-2 rounded-field px-2 text-left text-[12.5px] text-ink-3 hover:bg-hover hover:text-ink"
        >
          <span aria-hidden="true" className={`inline-block text-ink-3 transition-transform ${showAll ? "rotate-90" : ""}`}>›</span>
          {showAll ? "Show less" : `${projects.length - SHOWN} more`}
        </button>
      )}
    </>
  );
}

function WithCounts(props: Omit<Parameters<typeof ProjectRows>[0], "counts">) {
  const counts = useQuery(api.shell.projectCounts, {});
  return <ProjectRows {...props} counts={counts} />;
}

export default function ProjectList({
  filter,
  currentId,
  open,
  onToggle,
  onAdd,
  onSelect,
  onRemove,
}: {
  filter: string;
  currentId?: string;
  open: boolean;
  onToggle: () => void;
  onAdd: () => void;
  onSelect?: (id: string) => void;
  onRemove: (project: ProjectRow) => void;
}) {
  const projects = useQuery(api.projects.list, {}) as ProjectRow[] | undefined;
  const q = filter.trim().toLowerCase();
  const filtered = (projects ?? []).filter((p) => p.name.toLowerCase().includes(q));
  const rowProps = { projects: filtered, currentId, onSelect, onRemove };
  return (
    <section aria-label="Projects">
      <SectionToggle title="All projects" count={projects?.length} open={open} onToggle={onToggle} onAdd={onAdd} addLabel="New project" chevron />
      {open && projects === undefined && (
        <div aria-hidden className="mt-1 space-y-1 px-1.5">
          {[60, 45, 52].map((w) => (
            <div key={w} className="flex h-8 items-center gap-2.5">
              <span className="h-[22px] w-[22px] rounded-[5px] bg-hover" />
              <span className="h-3 rounded-[3px] bg-hover" style={{ width: `${w}%` }} />
            </div>
          ))}
        </div>
      )}
      {open && projects !== undefined && filtered.length === 0 && (
        <p className="px-1.5 pb-1 text-[12px] text-ink-3">{q ? "No projects match." : "No projects yet."}</p>
      )}
      {open && filtered.length > 0 && (
        <QueryBoundary fallback={<ProjectRows {...rowProps} />}>
          <WithCounts {...rowProps} />
        </QueryBoundary>
      )}
    </section>
  );
}
