import { useMemo } from "react";
import { Link } from "@/lib/spaRouter";
import { formatCost, formatTokens } from "@/lib/runFormat";
import { Block, PANEL, Quiet, ROW } from "./ledgerBlocks";

/** One bucket of `tokenUsageStats`; a model, an agent and a provider share it. */
type UsageBucket = { inputTokens: number; outputTokens: number; calls: number; estimatedCost?: number };

/** `api.orchestration.tokenUsageStats` (orchestration.ts). The page reads it
 * once for both halves of the sheet, so its poll stays a single request. */
export type UsageStats = {
  byAgent: Record<string, UsageBucket>;
  byModel: Record<string, UsageBucket>;
  totalInput: number;
  totalOutput: number;
  totalCalls: number;
  totalEstimatedCost: number;
  delegations: { total: number; byDecision: Record<string, number>; approvedRate: number };
  timeline: { time: number; value: number }[];
  truncated: boolean;
};

/** The delegation outcomes (`delegations.decision` in schema.ts). */
const DECISION_LABEL: Record<string, string> = {
  APPROVE: "Approved",
  REJECT: "Rejected",
  REVISE: "Revised",
  COMPLETE: "Completed",
  BLOCKED: "Blocked",
};

const bucketTokens = (bucket: UsageBucket) => bucket.inputTokens + bucket.outputTokens;

/** Heaviest first: the sheet shows where the tokens actually went. */
function heaviest(
  buckets: Record<string, UsageBucket>,
  take: number,
): { name: string; bucket: UsageBucket }[] {
  return Object.entries(buckets)
    .map(([name, bucket]) => ({ name, bucket }))
    .sort((a, b) => bucketTokens(b.bucket) - bucketTokens(a.bucket))
    .slice(0, take);
}

/** The timeline is cumulative, so each hour's own tokens are the step it adds. */
function lastHours(timeline: { time: number; value: number }[], hours: number): number[] {
  const steps = timeline
    .slice(1)
    .map((point, index) => Math.max(0, point.value - timeline[index].value));
  return steps.slice(-hours);
}

/**
 * What the machine spent: the calls, the tokens and the estimated cost, the
 * models those calls went through, and an hour by hour strip of the last day.
 * It is the wide half of the usage sheet, flowing under the run log in the
 * page's left column. Absent data renders as an empty state, never as a zero
 * that hides a missing provider report.
 */
export function UsageSpend({ stats }: { stats: UsageStats | undefined }) {
  const models = useMemo(() => (stats ? heaviest(stats.byModel, 5) : []), [stats]);
  const activity = useMemo(() => {
    const steps = stats ? lastHours(stats.timeline, 24) : [];
    return {
      steps,
      max: Math.max(1, ...steps),
      total: steps.reduce((sum, value) => sum + value, 0),
    };
  }, [stats]);

  if (!stats) {
    return (
      <div aria-label="Loading usage" aria-busy="true" className={`min-w-0 px-4 py-3.5 ${PANEL}`}>
        <div className="h-2.5 w-16 rounded bg-hover" />
        <div className="mt-3 h-3 w-2/3 rounded bg-hover" />
        <div className="mt-2 h-3 w-1/2 rounded bg-hover" />
      </div>
    );
  }

  const calls = stats.totalCalls;
  const facts = [
    { label: "Calls", value: String(stats.totalCalls) },
    { label: "Input", value: formatTokens(stats.totalInput) },
    { label: "Output", value: formatTokens(stats.totalOutput) },
    {
      label: "Est. cost",
      value: stats.totalEstimatedCost > 0 ? formatCost(stats.totalEstimatedCost) : "—",
    },
  ];

  return (
    <div className={`min-w-0 divide-y divide-line ${PANEL}`}>
      <Block
        label="Usage"
        note={calls > 0 ? `${calls} ${calls === 1 ? "call" : "calls"}` : "no call yet"}
        action={
          <Link href="/runs" className="outline-none hover:text-ink focus-visible:text-ink">
            Runs
          </Link>
        }
      >
        {calls === 0 ? (
          <Quiet>
            No LLM call has been recorded yet. Tokens, cost and the busiest model land here once an
            agent answers in a thread.
          </Quiet>
        ) : (
          <>
            <dl className="grid grid-cols-2 divide-x divide-line border-t border-line sm:grid-cols-4">
              {facts.map((fact) => (
                <div key={fact.label} className="min-w-0 px-4 py-3">
                  <dt className="text-caption truncate">{fact.label}</dt>
                  <dd className="mt-1.5 truncate font-mono text-sm tabular-nums leading-none text-ink">
                    {fact.value}
                  </dd>
                </div>
              ))}
            </dl>
            {stats.truncated && (
              <p className="px-4 py-2 text-[11px] text-ink-3">
                Totals cover the most recent 5,000 calls.
              </p>
            )}
          </>
        )}
      </Block>

      {calls > 0 && (
        <Block label="By model" note={models.length === 1 ? "1 model" : `${models.length} models`}>
          <ul className="divide-y divide-line border-t border-line">
            {models.map(({ name, bucket }) => (
              <li key={name} className={ROW}>
                <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink">
                  {name}
                </span>
                <span className="w-[44px] shrink-0 text-right font-mono text-[11px] tabular-nums text-ink-3">
                  {bucket.calls}×
                </span>
                <span className="w-[58px] shrink-0 text-right font-mono text-[12px] tabular-nums text-ink">
                  {formatTokens(bucketTokens(bucket))}
                </span>
                <span className="w-[60px] shrink-0 text-right font-mono text-[11px] tabular-nums text-ink-3">
                  {(bucket.estimatedCost ?? 0) > 0 ? formatCost(bucket.estimatedCost) : "—"}
                </span>
              </li>
            ))}
          </ul>
        </Block>
      )}

      {calls > 0 && (
        <Block label="Activity" note={`last 24 hours · ${formatTokens(activity.total)} tokens`}>
          <div className="px-4 pb-4 pt-1">
            <div aria-hidden="true" className="flex h-12 items-end gap-1">
              {activity.steps.map((value, index) => (
                <span
                  key={index}
                  className={`min-w-0 flex-1 rounded-t-[2px] ${value > 0 ? "bg-brand" : "bg-inset"}`}
                  style={{ height: `${Math.max(2, Math.round((value / activity.max) * 100))}%` }}
                />
              ))}
            </div>
            <p className="mt-2 text-[11.5px] text-ink-3">Each bar is one hour of recorded tokens.</p>
          </div>
        </Block>
      )}
    </div>
  );
}

/**
 * Who spent it: the agents behind those calls and the hand-off decisions the
 * team made. The narrow half of the usage sheet, flowing under the team rail in
 * the page's right column.
 */
export function UsageByAgent({ stats }: { stats: UsageStats | undefined }) {
  const agents = useMemo(() => (stats ? heaviest(stats.byAgent, 6) : []), [stats]);
  const decisions = useMemo(() => {
    if (!stats) return [];
    return Object.entries(stats.delegations.byDecision)
      .filter(([decision]) => DECISION_LABEL[decision] !== undefined)
      .sort((a, b) => b[1] - a[1])
      .map(([decision, count]) => ({ decision, count }));
  }, [stats]);

  if (!stats) {
    return (
      <div aria-hidden="true" className={`min-w-0 px-4 py-3.5 ${PANEL}`}>
        <div className="h-2.5 w-16 rounded bg-hover" />
        <div className="mt-3 h-3 w-full rounded bg-hover" />
      </div>
    );
  }

  return (
    <div className={`min-w-0 divide-y divide-line ${PANEL}`}>
      <Block label="By agent" note={agents.length === 0 ? "no call yet" : `${agents.length} agents`}>
        {agents.length === 0 ? (
          <Quiet>No agent has called a model yet. Per-agent usage lands here.</Quiet>
        ) : (
          <ul className="divide-y divide-line border-t border-line">
            {agents.map(({ name, bucket }) => (
              <li key={name} className={ROW}>
                <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-ink">
                  {name}
                </span>
                <span className="w-[40px] shrink-0 text-right font-mono text-[11px] tabular-nums text-ink-3">
                  {bucket.calls}×
                </span>
                <span className="w-[52px] shrink-0 text-right font-mono text-[11.5px] tabular-nums text-ink-2">
                  {formatTokens(bucketTokens(bucket))}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Block>

      <Block
        label="Decisions"
        note={
          stats.delegations.total > 0
            ? `${stats.delegations.total} · ${Math.round(stats.delegations.approvedRate * 100)}% approved`
            : "none yet"
        }
      >
        {decisions.length === 0 ? (
          <Quiet>
            No hand-off decision has been recorded yet. What the orchestrator approved, revised or
            blocked lands here.
          </Quiet>
        ) : (
          <ul className="divide-y divide-line border-t border-line">
            {decisions.map(({ decision, count }) => (
              <li key={decision} className={ROW}>
                <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink-2">
                  {DECISION_LABEL[decision]}
                </span>
                <span className="shrink-0 font-mono text-[12px] tabular-nums text-ink">{count}</span>
              </li>
            ))}
          </ul>
        )}
      </Block>
    </div>
  );
}
