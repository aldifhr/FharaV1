import { useMemo, type ReactNode } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../../api/functions/_generated/api";
import { ArrowUpRight } from "lucide-react";
import { Link } from "@/lib/spaRouter";
import InitialAvatar from "@/components/InitialAvatar";
import { StatusTag } from "@/components/ui/status-tag";
import { agentName, agentRoleText, fixedAgentIds, roleLabel, teamInDisplayOrder } from "@/lib/agentRoles";
import {
  agentStatusView,
  statusFromLeases,
  type AgentStatusKind,
  type LeaseEntry,
  type StatusMap,
} from "@/lib/teamStatus";
import { taskStatusLabel } from "@/lib/taskStatus";
import { projectHref, threadPath } from "@/lib/threadTree";
import { timeAgo } from "@/lib/format";
import { NEEDS_YOU_KIND_LABEL } from "@/lib/needsYouKind";
import { Block, PANEL, Quiet, ROW, ROW_LINK } from "./ledgerBlocks";
import { UsageByAgent, UsageSpend, type UsageStats } from "./UsageSheet";

/** Ink of a run row's status word. */
const TASK_STATUS_INK: Record<string, string> = {
  failed: "text-danger",
  rejected: "text-danger",
  needs_approval: "text-warn",
  waiting_input: "text-warn",
  blocked: "text-warn",
  paused: "text-ink-2",
  running: "text-brand",
  done: "text-ok",
  queued: "text-ink-2",
  cancelled: "text-ink-3",
};

/** The dot beside a run row. */
const TASK_STATUS_DOT: Record<string, string> = {
  failed: "bg-danger",
  rejected: "bg-danger",
  needs_approval: "bg-warn",
  waiting_input: "bg-warn",
  blocked: "bg-warn",
  paused: "bg-ink-3",
  running: "bg-brand",
  done: "bg-ok",
  queued: "bg-ink-3",
  cancelled: "bg-ink-3/60",
};

/** Ink of a team row's live status word. */
const AGENT_INK: Record<AgentStatusKind, string> = {
  idle: "text-ink-3",
  queued: "text-ink-2",
  thinking: "text-brand",
  working: "text-brand",
  testing: "text-brand",
  waiting: "text-warn",
  disabled: "text-ink-3",
};

/**
 * The pipeline's bands, worst first: what the machine is holding right now.
 * A status with no tasks is dropped, so the bar only ever shows real work.
 */
const PIPELINE: { status: string; bar: string }[] = [
  { status: "running", bar: "bg-brand" },
  { status: "needs_approval", bar: "bg-warn" },
  { status: "waiting_input", bar: "bg-warn/60" },
  { status: "queued", bar: "bg-ink-3/70" },
  { status: "paused", bar: "bg-ink-3/40" },
  { status: "failed", bar: "bg-danger" },
  { status: "blocked", bar: "bg-danger/60" },
  { status: "rejected", bar: "bg-danger/40" },
  { status: "done", bar: "bg-ok" },
  { status: "cancelled", bar: "bg-ink-3/25" },
];

/** The agent fields this sheet reads; the browser client is untyped, so the
 * team rail declares the one row shape it needs from `api.agents`. */
type OverviewAgent = {
  _id: string;
  name?: string | null;
  role?: string | null;
  isEnabled?: boolean | null;
  avatarParams?: unknown;
};

/**
 * Overview: the workspace's operations sheet. A wide column holds what waits
 * on your decision (it carries the amber wash while anything does), what the
 * machine ran last and what it spent; the rail beside it holds who is on the
 * team and what each of them used. Each column is its own stack, so a short
 * panel flows straight into the next one instead of leaving a band of empty
 * canvas under it while the other column is still running.
 *
 * Scoped to a project it covers that project's decisions, team, pipeline and
 * run log; unscoped it is the whole workspace's totals, with no project
 * filter — opening one project is what narrows the sheet.
 *
 * The project home (`/project/:projectId` with no thread open) renders the
 * scoped sheet, so opening a project lands on what it is doing rather than an
 * empty pane.
 */
export default function OverviewLedger({
  projectId,
  action,
}: {
  /** One project's sheet; every visible project when absent. */
  projectId?: string;
  /** The control beside the heading ("New project" on the workspace page). */
  action?: ReactNode;
}) {
  const data = useQuery(api.overview.get, projectId ? { projectId: projectId as never } : {});
  const active = useQuery(api.executionView.activeByAgent, {}) as Record<string, LeaseEntry> | undefined;
  // Read once for both halves of the usage sheet, so the numbers in the two
  // columns come from one poll rather than two.
  const usage = useQuery(api.orchestration.tokenUsageStats, projectId ? { projectId: projectId as never } : {}) as
    | UsageStats
    | undefined;
  const approve = useMutation(api.approvals.approve);
  const reject = useMutation(api.approvals.reject);

  const selectedProject = data?.projects.find((p) => p._id === projectId);
  const loading = data === undefined || active === undefined;

  // Live team status from the execution leases (the sidebar's fallback view),
  // with each lease's project name filled in so "elsewhere" reads properly.
  const status: StatusMap = useMemo(() => {
    if (!active) return {};
    const map = statusFromLeases(active, { projectId, otherProjects: "elsewhere", checkFirst: "review" });
    const projectNames = new Map<string, string>(
      (data?.projects ?? []).map((p: { _id: unknown; name: string }) => [String(p._id), p.name])
    );
    const named: StatusMap = {};
    for (const [agentId, entry] of Object.entries(map)) {
      const lease = active[agentId];
      named[agentId] = { ...entry, projectName: lease ? projectNames.get(lease.projectId) ?? null : null };
    }
    return named;
  }, [active, data, projectId]);

  // The team in its fixed display order (role order, never by status), each
  // with its live status word. Scoped, it is that project's team.
  const team = useMemo(() => {
    if (!data) return [];
    const projectAgentIds = projectId ? selectedProject?.agentIds : undefined;
    const agents: OverviewAgent[] = projectAgentIds
      ? data.agents.filter((a: OverviewAgent) => projectAgentIds.some((id) => id === a._id))
      : data.agents;
    return teamInDisplayOrder(agents, fixedAgentIds(agents)).map((agent) => {
      const lease = active?.[String(agent._id)];
      return { agent, lease, view: agentStatusView(status[String(agent._id)], { isEnabled: agent.isEnabled }) };
    });
  }, [data, active, status, projectId, selectedProject]);

  const totals = useMemo(
    () => ({
      tasks: data?.taskCounts.total ?? 0,
      done: data?.taskCounts.byStatus.done ?? 0,
      truncated: data?.taskCounts.truncated ?? false,
    }),
    [data]
  );

  const pipeline = useMemo(() => {
    const byStatus = data?.taskCounts.byStatus ?? {};
    return PIPELINE.map((band) => ({
      ...band,
      label: taskStatusLabel(band.status),
      count: byStatus[band.status] ?? 0,
    })).filter((band) => band.count > 0);
  }, [data]);

  const attentionCount = data?.needsYou.total ?? 0;
  const failedCount = data?.attentionTasks.length ?? 0;
  const workingCount = team.filter(
    ({ view }) => view.kind === "working" || view.kind === "testing" || view.kind === "thinking"
  ).length;

  const today = new Date().toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });

  const statusLine = loading
    ? "reading workspace state"
    : attentionCount > 0
      ? `${attentionCount} waiting on your decision`
      : workingCount > 0
        ? `${workingCount} ${workingCount === 1 ? "agent" : "agents"} executing`
        : "nothing is waiting";

  const inboxHref = projectId ? `/inbox?project=${projectId}` : "/inbox";

  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[26px] font-semibold leading-none tracking-[-0.035em] text-ink">
            {selectedProject ? `Overview · ${selectedProject.name}` : "Overview"}
          </h1>
          <p className="mt-2 flex items-center gap-2 text-[12.5px] text-ink-3">
            <span className="font-mono text-[12px] tabular-nums">{today}</span>
            <span aria-hidden="true" className="h-3 w-px bg-line-strong" />
            <span className="truncate">{statusLine}</span>
          </p>
        </div>
        {action}
      </header>

      <div className="mt-5 grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_304px]">
        {/* The wide column: what needs you, what ran, and what it cost. It is
            its own stack, so the usage panel starts right under the run log
            instead of below the taller team rail beside it. */}
        <div className="grid min-w-0 gap-4">
          {loading ? (
            <div aria-label="Loading overview" aria-busy="true" className={`min-w-0 divide-y divide-line ${PANEL}`}>
              {[0, 1].map((i) => (
                <div key={i} className="space-y-3 px-4 py-3.5">
                  <div className="h-2.5 w-24 rounded bg-hover" />
                  <div className="h-3 w-2/3 rounded bg-hover" />
                  <div className="h-3 w-1/2 rounded bg-hover" />
                </div>
              ))}
            </div>
          ) : (
            <div className={`min-w-0 divide-y divide-line ${PANEL}`}>
              {/* What needs you: the page's one action. The amber wash only
                  appears while something is actually waiting. */}
              <section className={`min-w-0 ${attentionCount > 0 ? "bg-warn-soft" : ""}`} aria-label="Waiting on you">
                <div className="flex items-baseline gap-2 px-4 pb-2 pt-3.5">
                  <h2 className="text-caption shrink-0">Waiting on you</h2>
                  <span className="font-mono text-[12px] tabular-nums text-ink">{attentionCount}</span>
                  {attentionCount > 0 && (
                    <Link
                      href={inboxHref}
                      className="ml-auto shrink-0 text-[11.5px] font-medium text-ink-3 outline-none hover:text-ink focus-visible:text-ink"
                    >
                      Inbox
                    </Link>
                  )}
                </div>
                {data.needsYou.items.length === 0 ? (
                  <Quiet>
                    Nothing needs your decision. Approvals, questions and review requests land here, with
                    the agent that is waiting for them.
                  </Quiet>
                ) : (
                  <ul className="divide-y divide-line border-t border-line">
                    {data.needsYou.items.slice(0, 5).map((item) => {
                      const approvalId = item.approvalId;
                      // A command approval is decided from its own diff sheet,
                      // so it only links here.
                      const decidable = approvalId !== null && item.kind !== "command";
                      // The row opens the waiting task's thread, not the
                      // project page: the sheet stays behind it.
                      const href = item.taskId
                        ? threadPath(item.projectId, { taskId: item.taskId, conversationId: null })
                        : projectHref(item.projectId);
                      const meta = [
                        item.projectName,
                        item.agentRole ? roleLabel(item.agentRole) : null,
                        item.note,
                      ]
                        .filter(Boolean)
                        .join(" · ");
                      return (
                        <li key={item.key} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2.5">
                          <StatusTag tone="warn" className="shrink-0">
                            {NEEDS_YOU_KIND_LABEL[item.kind] ?? item.kind}
                          </StatusTag>
                          <Link href={href} className="min-w-0 flex-1 outline-none focus-visible:underline">
                            <span className="block truncate text-[13.5px] font-medium leading-snug text-ink">
                              {item.title}
                            </span>
                            <span className="block truncate text-[11.5px] text-ink-3">{meta}</span>
                          </Link>
                          <span className="shrink-0 font-mono text-[11px] tabular-nums text-ink-3">
                            {timeAgo(item.at)}
                          </span>
                          {decidable ? (
                            <span className="ml-auto flex shrink-0 items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => reject({ approvalId })}
                                className="h-7 rounded-field border border-line px-2 text-[12px] font-medium text-ink-2 outline-none transition-colors hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-ink/30"
                              >
                                Reject
                              </button>
                              <button
                                type="button"
                                onClick={() => approve({ approvalId })}
                                className="h-7 rounded-field bg-brand px-2 text-[12px] font-medium text-brand-ink outline-none transition-colors hover:bg-brand-hover focus-visible:ring-2 focus-visible:ring-brand/40"
                              >
                                Approve
                              </button>
                            </span>
                          ) : (
                            <Link
                              href={href}
                              aria-label={`Open ${item.title}`}
                              className="shrink-0 text-ink-3 outline-none transition-colors hover:text-ink focus-visible:text-ink max-sm:hidden"
                            >
                              <ArrowUpRight size={15} />
                            </Link>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              <Block
                label="Recent runs"
                note={
                  failedCount > 0 && totals.tasks > 0
                    ? `${totals.done}/${totals.tasks} done · ${failedCount} failed`
                    : totals.tasks > 0
                      ? `${totals.done}/${totals.tasks} done`
                      : "no task yet"
                }
                action={
                  <Link href="/runs" className="outline-none hover:text-ink focus-visible:text-ink">
                    All runs
                  </Link>
                }
              >
                {data.recentTasks.length === 0 ? (
                  <Quiet>No task has run yet. Ask the team for something in a thread.</Quiet>
                ) : (
                  <ul className="divide-y divide-line border-t border-line">
                    {data.recentTasks.slice(0, 8).map((t) => (
                      <li key={t._id}>
                        <Link
                          href={threadPath(t.projectId, { taskId: t._id, conversationId: null })}
                          className={ROW_LINK}
                        >
                          <span
                            aria-hidden="true"
                            className={`h-1.5 w-1.5 shrink-0 rounded-full ${TASK_STATUS_DOT[t.status] ?? "bg-ink-3"}`}
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[13px] font-medium leading-snug text-ink">
                              {t.title}
                            </span>
                            <span className="block truncate text-[11.5px] text-ink-3">{t.projectName}</span>
                          </span>
                          <span
                            className={`w-[88px] shrink-0 text-right text-[11.5px] font-medium ${TASK_STATUS_INK[t.status] ?? "text-ink-2"}`}
                          >
                            {taskStatusLabel(t.status)}
                          </span>
                          <span className="w-[58px] shrink-0 text-right font-mono text-[11px] tabular-nums text-ink-3">
                            {timeAgo(t._creationTime)}
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
                {totals.truncated && (
                  <p className="px-4 pb-3 text-[11px] text-ink-3">
                    Counts cover the most recent 1,000 tasks.
                  </p>
                )}
              </Block>

              <Block label="Pipeline" note={`${totals.done}/${totals.tasks} done`}>
                {pipeline.length === 0 ? (
                  <Quiet>No task has run yet, so the pipeline is empty.</Quiet>
                ) : (
                  <div className="px-4 pb-4">
                    {/* The bar is the composition of the work; the legend
                        spells it out, so the bar itself stays decorative. */}
                    <div aria-hidden="true" className="flex h-1.5 overflow-hidden rounded-full bg-inset">
                      {pipeline.map((band) => (
                        <span
                          key={band.status}
                          className={band.bar}
                          style={{ width: `${(band.count / Math.max(1, totals.tasks)) * 100}%` }}
                        />
                      ))}
                    </div>
                    <ul className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1.5">
                      {pipeline.map((band) => (
                        <li key={band.status} className="flex items-center gap-1.5 text-[11.5px]">
                          <span
                            aria-hidden="true"
                            className={`h-1.5 w-1.5 shrink-0 rounded-full ${band.bar}`}
                          />
                          <span className="text-ink-2">{band.label}</span>
                          <span className="font-mono tabular-nums text-ink-3">{band.count}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </Block>
            </div>
          )}

          <UsageSpend stats={usage} />
        </div>

        {/* The rail: who is on the team, and the spend each of them accounts
            for. Its own stack too, so the rows read as one column. */}
        <div className="grid min-w-0 gap-4">
          {loading ? (
            <div aria-hidden="true" className={`space-y-3 px-4 py-3.5 ${PANEL}`}>
              <div className="h-2.5 w-16 rounded bg-hover" />
              <div className="h-3 w-full rounded bg-hover" />
              <div className="h-3 w-2/3 rounded bg-hover" />
            </div>
          ) : (
            <div className={`min-w-0 ${PANEL}`}>
              <Block
                label="Team"
                note={
                  team.length === 0
                    ? "no agent"
                    : workingCount > 0
                      ? `${workingCount} of ${team.length} working`
                      : `${team.length} idle`
                }
              >
                {team.length === 0 ? (
                  <Quiet>No agent on this project yet. Add one from Settings → Agents.</Quiet>
                ) : (
                  <ul className="divide-y divide-line border-t border-line">
                    {team.map(({ agent, lease, view }) => {
                      const name = agentName(agent);
                      const caption = view.detail ?? agentRoleText(agent) ?? "No task";
                      const row = (
                        <>
                          <InitialAvatar
                            agent
                            avatarParams={agent.avatarParams}
                            name={name}
                            size={22}
                            status={view.avatar}
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[12.5px] font-medium leading-snug text-ink">
                              {name}
                            </span>
                            <span className="block truncate text-[11px] text-ink-3">{caption}</span>
                          </span>
                          <span className={`shrink-0 text-[11px] font-medium ${AGENT_INK[view.kind]}`}>
                            {view.label}
                          </span>
                        </>
                      );
                      return (
                        <li key={String(agent._id)}>
                          {lease ? (
                            <Link
                              href={threadPath(lease.projectId, { taskId: lease.taskId, conversationId: null })}
                              className={ROW_LINK}
                              title={`${view.label} · ${lease.taskTitle}`}
                            >
                              {row}
                            </Link>
                          ) : (
                            <div className={ROW}>{row}</div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </Block>
            </div>
          )}

          <UsageByAgent stats={usage} />
        </div>
      </div>
    </>
  );
}
