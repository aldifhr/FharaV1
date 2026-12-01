import { useMemo } from "react";
import { useMutation, useQuery } from "@fhara/runtime/react";
import { api } from "@fhara/runtime/api";
import { Link, useSearchParams } from "@/lib/spaRouter";
import { ArrowUpRight, Plus } from "lucide-react";
import AppShell from "@/components/shell/AppShell";
import ProjectAvatar from "@/components/shell/ProjectAvatar";
import InitialAvatar from "@/components/InitialAvatar";
import { roleLabel } from "@/lib/agentRoles";
import { useNewProject } from "@/components/NewProject";
import { statusFromLeases, teamStatusLabel, type LeaseEntry } from "@/lib/teamStatus";
import { projectHref } from "@/lib/threadTree";
import { requestThread } from "@/lib/pendingThread";

/** Needs-you item kinds (shell.ts NeedsYouKind). */
const NEEDS_KIND_LABEL: Record<string, string> = {
  push: "Push",
  changes: "Changes",
  command: "Command",
  merge: "Merge",
  question: "Question",
  review: "Review",
  pr: "Pull request",
  options: "Options",
};

const TASK_STATUS_LABEL: Record<string, string> = {
  queued: "Queued",
  running: "Running",
  needs_approval: "Approval",
  waiting_input: "Input",
  paused: "Paused",
  done: "Done",
  rejected: "Rejected",
  failed: "Failed",
  cancelled: "Cancelled",
};

/** The dot beside a task, and the ink its status word takes. */
const STATUS_DOT: Record<string, string> = {
  failed: "bg-danger",
  rejected: "bg-danger",
  needs_approval: "bg-warn",
  waiting_input: "bg-warn",
  paused: "bg-ink-3",
  running: "bg-brand",
  done: "bg-ok",
  queued: "bg-ink-3",
  cancelled: "bg-ink-3",
};

const STATUS_INK: Record<string, string> = {
  failed: "text-danger",
  rejected: "text-danger",
  needs_approval: "text-warn",
  waiting_input: "text-warn",
  paused: "text-ink-2",
  running: "text-brand",
  done: "text-ok",
  queued: "text-ink-2",
  cancelled: "text-ink-3",
};

function ago(ts: number | null | undefined): string {
  if (!ts) return "—";
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

/**
 * A ledger section: a margin column (what this block is, how many, the way
 * out of it) and the rows themselves, separated by one rule. The margin is
 * the page's spine, so every section reads at the same left edge.
 */
function Section({
  label,
  count,
  note,
  action,
  children,
}: {
  label: string;
  count?: number;
  note?: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="grid border-t border-line sm:grid-cols-[176px_minmax(0,1fr)]">
      <div className="flex items-start justify-between gap-3 px-4 py-3.5 sm:block sm:border-r sm:border-line">
        <div>
          <h2 className="text-[11px] font-semibold leading-none text-ink-3">{label}</h2>
          {count !== undefined && (
            <p className="mt-2 font-mono text-[20px] font-medium leading-none tabular-nums text-ink">
              {count}
            </p>
          )}
          {note && <p className="mt-1.5 text-[11.5px] leading-tight text-ink-3">{note}</p>}
        </div>
        {action && <div className="shrink-0 pt-0.5 sm:mt-2.5">{action}</div>}
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

function Quiet({ children }: { children: React.ReactNode }) {
  return <p className="px-4 py-3.5 text-[12.5px] text-ink-3">{children}</p>;
}

/**
 * Overview: one ledger sheet for the workspace. The project index sits on top,
 * each project carrying its own state as a 2px rule; below it three ruled
 * sections — what waits on your decision, what is executing, and the run log —
 * each with its count in the sheet's margin.
 */
export default function Home() {
  const { openNewProject } = useNewProject();
  const selectedProjectId = useSearchParams().get("project") ?? undefined;
  const data = useQuery(api.overview.get, selectedProjectId ? { projectId: selectedProjectId as never } : {});
  const active = useQuery(api.executionView.activeByAgent, {}) as Record<string, LeaseEntry> | undefined;
  const approve = useMutation(api.approvals.approve);
  const reject = useMutation(api.approvals.reject);

  const running = useMemo(() => {
    if (!data || !active) return [];
    const status = statusFromLeases(active, { otherProjects: "elsewhere", checkFirst: "review" });
    const projectName = new Map(data.projects.map((p) => [String(p._id), p.name]));
    return Object.entries(active)
      .map(([agentId, lease]) => ({
        agent: data.agents.find((a) => String(a._id) === agentId),
        lease,
        word: teamStatusLabel(status[agentId]),
        projectName: projectName.get(String(lease.projectId)) ?? "",
      }))
      .filter((r) => r.agent && (!selectedProjectId || String(r.lease.projectId) === selectedProjectId));
  }, [data, active, selectedProjectId]);

  const totals = useMemo(
    () => ({ tasks: data?.taskCounts.total ?? 0, done: data?.taskCounts.byStatus.done ?? 0 }),
    [data],
  );

  const today = new Date().toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  const attentionCount = data?.needsYou.total ?? 0;
  const failedTasks = data?.attentionTasks ?? [];
  const selectedProjectName = data?.projects.find((p) => p._id === selectedProjectId)?.name;
  const loading = data === undefined || active === undefined;

  const statusLine = loading
    ? "reading workspace state"
    : attentionCount > 0
      ? `${attentionCount} waiting on your decision`
      : running.length > 0
        ? `${running.length} ${running.length === 1 ? "agent" : "agents"} executing`
        : "nothing is waiting";

  return (
    <AppShell maxWidth="max-w-[1240px] min-[112.5rem]:max-w-[1440px]" mainClassName="px-6 py-7 max-[979px]:px-4 max-[979px]:py-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[26px] font-semibold leading-none tracking-[-0.035em] text-ink">
            {selectedProjectName ? `Overview · ${selectedProjectName}` : "Overview"}
          </h1>
          <p className="mt-2 flex items-center gap-2 text-[12.5px] text-ink-3">
            <span className="font-mono text-[12px] tabular-nums">{today}</span>
            <span aria-hidden="true" className="h-3 w-px bg-line-strong" />
            <span className="truncate">{statusLine}</span>
          </p>
        </div>
        <button
          type="button"
          onClick={openNewProject}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-field bg-brand px-2.5 text-[12.5px] font-medium text-brand-ink outline-none transition-colors hover:bg-brand-hover focus-visible:ring-2 focus-visible:ring-brand/40"
        >
          <Plus size={14} aria-hidden="true" /> New project
        </button>
      </header>

      <div className="mt-5 overflow-hidden rounded-panel border border-line bg-panel shadow-card">
        {loading ? (
          <div aria-label="Loading overview">
            <div className="flex border-b border-line">
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex items-center gap-2.5 border-r border-line px-4 py-3.5 last:border-r-0">
                  <div className="h-5 w-5 rounded bg-hover" />
                  <div className="h-2.5 w-20 rounded bg-hover" />
                </div>
              ))}
            </div>
            {[0, 1, 2].map((i) => (
              <div key={i} className="grid border-t border-line sm:grid-cols-[176px_minmax(0,1fr)]">
                <div className="px-4 py-3.5">
                  <div className="h-2.5 w-16 rounded bg-hover" />
                  <div className="mt-2.5 h-4 w-6 rounded bg-hover" />
                </div>
                <div className="space-y-3 px-4 py-3.5">
                  <div className="h-3 w-2/3 rounded bg-hover" />
                  <div className="h-3 w-1/2 rounded bg-hover" />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <>
            {/* Project index: tabs filter the ledger below instead of opening
                the workspace; the 2px rule still carries each project's state. */}
            <nav aria-label="Projects" className="shell-scroll flex overflow-x-auto border-b border-line">
              <Link
                href="/"
                aria-current={!selectedProjectId ? "page" : undefined}
                className={`flex shrink-0 items-center border-r border-line px-4 py-3.5 text-[13px] font-medium outline-none transition-colors hover:bg-hover/40 focus-visible:bg-hover/40 ${!selectedProjectId ? "bg-hover/60 text-ink" : "text-ink-2"}`}
              >
                All projects
              </Link>
              {data.perProject.length === 0 ? (
                <p className="px-4 py-3.5 text-[12.5px] text-ink-3">
                  No projects yet. Add a project folder to get started.
                </p>
              ) : (
                data.perProject.map((p) => {
                  const total = p.totalTasks;
                  const selected = selectedProjectId === p._id;
                  const pct = total > 0 ? Math.round((p.done / total) * 100) : 0;
                  const rule =
                    p.failed > 0
                      ? "bg-danger"
                      : p.pendingApprovals > 0
                        ? "bg-warn"
                        : p.running > 0
                          ? "bg-brand"
                          : total > 0 && p.done === total
                            ? "bg-ok"
                            : "bg-line-strong";
                  return (
                    <Link
                      key={p._id}
                      href={selected ? "/" : `/?project=${p._id}`}
                      aria-current={selected ? "page" : undefined}
                      className={`group relative flex min-w-0 shrink-0 items-center gap-2.5 border-r border-line px-4 py-3.5 outline-none transition-colors last:border-r-0 hover:bg-hover/40 focus-visible:bg-hover/40 ${selected ? "bg-hover/60" : ""}`}
                      title={selected ? "Show all projects" : `Show only ${p.name}`}
                    >
                      <ProjectAvatar name={p.name} size={20} />
                      <span className="truncate text-[13px] font-medium text-ink">{p.name}</span>
                      <span className="font-mono text-[11px] tabular-nums text-ink-3">
                        {total > 0 ? `${p.done}/${total}` : "—"}
                      </span>
                      {p.failed > 0 && (
                        <span className="font-mono text-[11px] tabular-nums text-danger">{p.failed}✕</span>
                      )}
                      <span
                        aria-hidden="true"
                        className={`absolute inset-x-0 bottom-0 h-[2px] ${rule}`}
                      />
                      <span className="sr-only">{pct}% done</span>
                    </Link>
                  );
                })
              )}
            </nav>

            <Section
              label="Waiting on you"
              count={attentionCount}
              note={attentionCount > 0 ? "a decision" : "nothing"}
              action={
                attentionCount > 0 ? (
                  <Link
                    href={selectedProjectId ? `/inbox?project=${selectedProjectId}` : "/inbox"}
                    className="text-[11.5px] font-medium text-ink-3 hover:text-ink"
                  >
                    Inbox
                  </Link>
                ) : undefined
              }
            >
              {attentionCount === 0 ? (
                <Quiet>Nothing needs your decision. Approvals and questions land here.</Quiet>
              ) : (
                <ul className="divide-y divide-line">
                  {data.needsYou.items.slice(0, 6).map((item) => {
                    const decidable = item.approvalId !== null && item.kind !== "command";
                    const href = projectHref(item.projectId);
                    return (
                      <li key={item.key}>
                        <div className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-hover/40">
                          <Link
                            href={href}
                            onClick={() => item.taskId && requestThread(item.projectId, item.taskId)}
                            className="grid min-w-0 flex-1 grid-cols-[76px_1fr] items-center gap-3 outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
                          >
                            <span className="flex min-w-0 items-center gap-1.5">
                              <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-warn" />
                              <span className="truncate text-[11px] font-medium text-ink-3">
                                {NEEDS_KIND_LABEL[item.kind] ?? item.kind}
                              </span>
                            </span>
                            <span className="min-w-0">
                              <span className="block truncate text-[13.5px] font-medium text-ink">
                                {item.title}
                              </span>
                              <span className="block truncate text-[11.5px] text-ink-3">
                                {item.projectName}
                                {item.note ? ` · ${item.note}` : ""}
                              </span>
                            </span>
                          </Link>
                          {decidable ? (
                            <div className="flex shrink-0 items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => reject({ approvalId: item.approvalId! })}
                                className="h-7 rounded-field border border-line px-2 text-[12px] font-medium text-ink-2 outline-none transition-colors hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-ink/30"
                              >
                                Reject
                              </button>
                              <button
                                type="button"
                                onClick={() => approve({ approvalId: item.approvalId! })}
                                className="h-7 rounded-field bg-brand px-2 text-[12px] font-medium text-brand-ink outline-none transition-colors hover:bg-brand-hover focus-visible:ring-2 focus-visible:ring-brand/40"
                              >
                                Approve
                              </button>
                            </div>
                          ) : (
                            <Link
                              href={href}
                              onClick={() => item.taskId && requestThread(item.projectId, item.taskId)}
                              className="shrink-0 text-ink-3 outline-none transition-colors hover:text-ink focus-visible:text-ink max-sm:hidden"
                              aria-label={`Open ${item.title}`}
                            >
                              <ArrowUpRight size={15} />
                            </Link>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Section>

            <Section
              label="Executing now"
              count={running.length}
              note={
                selectedProjectName
                  ? `${data?.projects.find((p) => p._id === selectedProjectId)?.agentIds?.length ?? 0} on the team`
                  : `${data?.agents.length ?? 0} on the team`
              }
            >
              {running.length === 0 ? (
                <Quiet>No agent is executing. Tasks you start appear here while they run.</Quiet>
              ) : (
                <ul className="divide-y divide-line">
                  {running.map(({ agent, lease, word, projectName }) => (
                    <li key={String(agent!._id)}>
                      <Link
                        href={`/project/${lease.projectId}`}
                        className="flex items-center gap-2.5 px-4 py-2.5 transition-colors hover:bg-hover/40"
                      >
                        <InitialAvatar
                          agent
                          avatarParams={agent!.avatarParams}
                          name={roleLabel(agent!.role)}
                          size={24}
                          status="working"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13.5px] leading-snug">
                            <span className="font-medium text-ink">{roleLabel(agent!.role)}</span>
                            <span className="text-ink-3"> · {word}</span>
                          </span>
                          <span className="block truncate text-[11.5px] text-ink-3">
                            {lease.taskTitle}
                            {projectName ? ` · ${projectName}` : ""}
                          </span>
                        </span>
                        <span
                          className="shell-dots flex shrink-0 items-center gap-[3px] text-brand"
                          aria-hidden="true"
                        >
                          <i />
                          <i />
                          <i />
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Section>

            <Section
              label="Run log"
              count={totals.tasks}
              note={
                failedTasks.length > 0 ? (
                  <span className="text-danger">{failedTasks.length} failed</span>
                ) : (
                  `${totals.done} done`
                )
              }
              action={
                <Link href="/runs" className="text-[11.5px] font-medium text-ink-3 hover:text-ink">
                  All runs
                </Link>
              }
            >
              {data.recentTasks.length === 0 ? (
                <Quiet>No tasks yet. Ask the team for something in a project chat.</Quiet>
              ) : (
                <>
                  <div className="grid grid-cols-[10px_minmax(0,1fr)_96px_74px] items-center gap-3 border-b border-line bg-panel-2 px-4 py-1.5">
                    <span aria-hidden="true" />
                    <span className="text-caption">Task</span>
                    <span className="text-right text-caption">Status</span>
                    <span className="text-right text-caption">When</span>
                  </div>
                  <ul className="divide-y divide-line">
                    {data.recentTasks.slice(0, 8).map((t) => (
                      <li key={t._id}>
                        <Link
                          href={`/project/${t.projectId}`}
                          className="grid grid-cols-[10px_minmax(0,1fr)_96px_74px] items-center gap-3 px-4 py-2 text-[13px] transition-colors hover:bg-hover/40"
                        >
                          <span
                            aria-hidden="true"
                            className={`h-1.5 w-1.5 rounded-full ${STATUS_DOT[t.status] ?? "bg-ink-3"}`}
                          />
                          <span className="min-w-0">
                            <span className="block truncate font-medium text-ink">{t.title}</span>
                            <span className="block truncate text-[11.5px] text-ink-3">{t.projectName}</span>
                          </span>
                          <span
                            className={`text-right text-[11.5px] font-medium ${STATUS_INK[t.status] ?? "text-ink-2"}`}
                          >
                            {TASK_STATUS_LABEL[t.status] ?? t.status}
                          </span>
                          <span className="text-right font-mono text-[11.5px] tabular-nums text-ink-3">
                            {ago(t._creationTime)}
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </Section>
          </>
        )}
      </div>
    </AppShell>
  );
}
