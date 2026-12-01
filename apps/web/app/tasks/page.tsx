import { useQuery } from "@fhara/runtime/react";
import { api } from "@fhara/runtime/api";
import { ArrowUpRight, FolderKanban } from "lucide-react";
import AppShell from "@/components/shell/AppShell";
import TaskBoard from "@/components/TaskBoard";
import { Link, useRouter, useSearchParams } from "@/lib/spaRouter";
import { useWorkspace } from "@/app/WorkspaceContext";
import WorkspaceShell from "@/app/WorkspaceClient";

type ProjectOption = { _id: string; name: string };

function projectTasksHref(projectId: string) {
  return `/tasks?project=${encodeURIComponent(projectId)}`;
}

function ProjectPicker() {
  const projects = useQuery(api.projects.list, {}) as ProjectOption[] | undefined;
  const router = useRouter();

  const openProject = (projectId: string) => {
    if (projectId) router.push(projectTasksHref(projectId));
  };

  return (
    <AppShell maxWidth="max-w-[1240px]" mainClassName="px-6 py-7 max-[979px]:px-4 max-[979px]:py-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-semibold leading-none tracking-[-0.035em] text-ink">Board</h1>
          <p className="mt-2 text-[12.5px] text-ink-3">Choose a project to open its task board.</p>
        </div>
        <label className="flex items-center gap-2 text-[12px] font-medium text-ink-2">
          Project
          <select
            defaultValue=""
            onChange={(event) => openProject(event.currentTarget.value)}
            disabled={!projects?.length}
            className="h-9 min-w-48 rounded-field border border-line bg-panel px-3 text-[12.5px] text-ink outline-none focus:border-brand/50 focus-visible:ring-2 focus-visible:ring-brand/30 disabled:opacity-60"
          >
            <option value="" disabled>
              {projects === undefined ? "Loading projects…" : projects.length ? "Select a project" : "No projects"}
            </option>
            {(projects ?? []).map((project) => (
              <option key={project._id} value={project._id}>{project.name}</option>
            ))}
          </select>
        </label>
      </header>

      {projects === undefined ? (
        <p className="mt-8 text-[13px] text-ink-3" aria-live="polite">Loading projects…</p>
      ) : projects.length === 0 ? (
        <p className="mt-8 rounded-card border border-line bg-panel px-4 py-6 text-[13px] text-ink-3">
          No projects yet. Create a project to start organizing tasks.
        </p>
      ) : (
        <div className="mt-7 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {projects.map((project) => (
            <Link
              key={project._id}
              href={projectTasksHref(project._id)}
              className="group flex min-w-0 items-center gap-3 rounded-card border border-line bg-panel p-4 outline-none transition-colors hover:border-line-strong hover:bg-hover focus-visible:ring-2 focus-visible:ring-brand/40"
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand">
                <FolderKanban size={18} aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13.5px] font-semibold text-ink">{project.name}</span>
                <span className="mt-1 block text-[11.5px] text-ink-3">Open task board</span>
              </span>
              <ArrowUpRight size={15} aria-hidden="true" className="shrink-0 text-ink-3 transition group-hover:text-ink" />
            </Link>
          ))}
        </div>
      )}
    </AppShell>
  );
}

function ProjectTasksBoard() {
  const { projectId, selectedTaskId, selectTask } = useWorkspace();
  const projects = useQuery(api.projects.list, {}) as ProjectOption[] | undefined;
  const projectName = projects?.find((project) => project._id === projectId)?.name;
  const router = useRouter();

  return (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-panel">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4 sm:px-7">
        <div className="min-w-0">
          <h1 className="text-[21px] font-semibold leading-tight tracking-[-0.025em] text-ink">Board</h1>
          <p className="mt-1 truncate text-[12px] text-ink-3">{projectName ?? "Loading project…"}</p>
        </div>
        <label className="flex items-center gap-2 text-[12px] font-medium text-ink-2">
          Project
          <select
            value={projectId}
            onChange={(event) => {
              const nextProjectId = event.currentTarget.value;
              router.push(nextProjectId ? projectTasksHref(nextProjectId) : "/tasks");
            }}
            disabled={projects === undefined}
            className="h-9 max-w-[min(56vw,260px)] rounded-field border border-line bg-panel px-3 text-[12.5px] text-ink outline-none focus:border-brand/50 focus-visible:ring-2 focus-visible:ring-brand/30 disabled:opacity-60"
          >
            {(projects ?? []).map((project) => (
              <option key={project._id} value={project._id}>{project.name}</option>
            ))}
          </select>
        </label>
      </header>
      <div className="shell-scroll min-h-0 flex-1 overflow-auto p-4 sm:p-6">
        <TaskBoard
          projectId={projectId}
          selectedTaskId={selectedTaskId}
          onSelectTask={selectTask}
        />
      </div>
    </main>
  );
}

export default function TasksPage() {
  const projectId = useSearchParams().get("project");

  return projectId ? (
    <WorkspaceShell key={projectId} projectId={projectId}>
      <ProjectTasksBoard />
    </WorkspaceShell>
  ) : (
    <ProjectPicker />
  );
}
