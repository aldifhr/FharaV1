import { CheckCircle2, MinusCircle, Monitor, Smartphone, Tablet, XCircle } from "lucide-react";
import { clockTime } from "@/lib/format";

type TaskEvent = {
  _id: string;
  type: string;
  payload?: any;
  _creationTime: number;
};

type EvalCheck = { name?: string; label?: string; status?: string; details?: string };

const VIEWPORTS = [
  { key: "desktop", label: "Desktop", width: 1440, height: 900, Icon: Monitor },
  { key: "tablet", label: "Tablet", width: 768, height: 1024, Icon: Tablet },
  { key: "mobile", label: "Mobile", width: 375, height: 812, Icon: Smartphone },
] as const;

function statusIcon(status: string) {
  return status === "passed"
    ? <CheckCircle2 size={14} className="text-ok" />
    : status === "failed"
      ? <XCircle size={14} className="text-danger" />
      : <MinusCircle size={14} className="text-warn" />;
}

/** The verdict chip's tint, from the semantic tokens rather than a palette. */
const VERDICT_TONE: Record<string, string> = {
  passed: "bg-ok/12 text-ok",
  inconclusive: "bg-warn/12 text-warn",
  failed: "bg-danger/12 text-danger",
};

const timeLabel = clockTime;

/**
 * QA results for a task, derived from real backend data only:
 * - `task.check` events emitted by the worker QA runner
 *   (worker `execution/qa.ts`: "desktop viewport", "tablet viewport",
 *   "mobile viewport" at 1440 / 768 / 375) and the static verifier
 *   (`verify:*` labels),
 * - the persisted `evaluations` row (`executionView.getForTask().evaluation`).
 * Renders an honest empty state when neither exists — no invented results.
 */
export default function QaPanel({
  events,
  evaluation,
}: {
  events: TaskEvent[] | undefined;
  evaluation?: { verdict: string; checks?: EvalCheck[]; notes?: string } | null;
}) {
  const checks = (events ?? []).filter((e) => e.type === "task.check");
  const viewportRows = VIEWPORTS.map((vp) => {
    const matches = checks.filter((e) => (e.payload?.label ?? "").toLowerCase().startsWith(vp.key));
    const latest = matches[matches.length - 1];
    return {
      ...vp,
      status: (latest?.payload?.status as string | undefined) ?? null,
      details: latest?.payload?.details as string | undefined,
      at: latest?._creationTime,
    };
  }).filter((row) => row.status !== null);
  const otherChecks = checks.filter(
    (e) => !VIEWPORTS.some((vp) => (e.payload?.label ?? "").toLowerCase().startsWith(vp.key))
  );
  const evalChecks = evaluation?.checks ?? [];
  // The same verification check is recorded both as a task.check event
  // (worker) and inside the evaluation row — merge by name so it only
  // renders once (the event's details win when both exist).
  const mergedChecks = [
    ...otherChecks.map((e) => ({
      name: e.payload?.label ?? "check",
      status: e.payload?.status ?? "inconclusive",
      details: e.payload?.details,
    })),
    ...evalChecks.filter(
      (c) =>
        !otherChecks.some((e) => (e.payload?.label ?? "") === (c.name ?? c.label ?? ""))
    ),
  ];

  // Nothing ran: render nothing. The old dashed placeholder promised
  // "Responsive QA (Desktop/Tablet/Mobile) … once the worker runs them"
  // even for structural-only tasks that never run viewport checks.
  if (checks.length === 0 && !evaluation) return null;

  return (
    <section className="overflow-hidden rounded-card border border-line bg-panel">
      <header className="flex items-center justify-between border-b border-line px-3.5 py-2.5">
        <h3 className="text-caption">QA checks</h3>
        {evaluation && (
          <span
            className={`rounded-field px-2 py-0.5 text-[11px] font-semibold ${VERDICT_TONE[evaluation.verdict] ?? "bg-hover text-ink-2"}`}
          >
            {evaluation.verdict}
          </span>
        )}
      </header>
      {viewportRows.length > 0 && (
        <ul className="divide-y divide-line">
          {viewportRows.map((row) => (
            <li key={row.key} className="flex items-center gap-2.5 px-3.5 py-2.5">
              <row.Icon size={15} className="shrink-0 text-ink-3" />
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-medium text-ink">
                  {row.label} <span className="font-normal text-ink-3">{row.width}px</span>
                </p>
                {row.details && <p className="mt-0.5 truncate text-[12px] text-ink-3">{row.details}</p>}
              </div>
              {row.at && <span className="shrink-0 text-[11px] tabular-nums text-ink-3">{timeLabel(row.at)}</span>}
              <span className="shrink-0">{statusIcon(row.status ?? "inconclusive")}</span>
              <span className="w-20 shrink-0 text-right text-[12px] font-medium capitalize text-ink-2">{row.status}</span>
            </li>
          ))}
        </ul>
      )}
      {(mergedChecks.length > 0) && (
        <div className="border-t border-line px-3.5 py-3">
          <h4 className="text-caption">Test results</h4>
          <ul className="mt-2 space-y-1.5">
            {mergedChecks.map((c, i) => (
              <li key={`check-${i}`} className="flex items-center gap-2 text-[12px] text-ink">
                {statusIcon(c.status ?? "inconclusive")}
                <span className="min-w-0 flex-1 truncate">{c.name}</span>
                {c.details && <span className="hidden max-w-40 truncate text-ink-3 sm:block">{c.details}</span>}
                <span className="shrink-0 capitalize text-ink-3">{c.status ?? ""}</span>
              </li>
            ))}
          </ul>
          {evaluation?.notes && <p className="mt-2 text-[12px] text-ink-3">{evaluation.notes}</p>}
        </div>
      )}
    </section>
  );
}
