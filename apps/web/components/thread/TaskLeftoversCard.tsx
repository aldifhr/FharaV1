import { useQuery } from "convex/react";
import { api } from "../../../api/functions/_generated/api";
import { StatusTag } from "../ui/status-tag";

/**
 * "Still open" (GAP-THREADBEAR.MD, item 1): what the task's own records show it
 * never finished — a proposed file never committed, a commit never pushed, a pull
 * request that has not reached the main branch, an approval waiting on the user, a
 * running fix or child task, a question still open on its brief.
 *
 * The list comes from `taskLeftovers.forTask`, which derives it from
 * `changes.forTask` and three counts, so the rule lives on the backend and this
 * card only renders it. Read-only: it never blocks `done` and never changes a
 * status — a task may stop on purpose with work still open, and this is how the
 * user sees that before closing the thread.
 *
 * A changed file only reads as open work once the task ended: a landed file is
 * done, a file the pending approval names is approved from the approval card,
 * and a run that ended before its apply gate leaves files nothing can approve
 * any more — so that row says where to go instead of implying a button.
 */
type LeftoverView = {
  status: string;
  items: Array<{ kind: string; level: "blocking" | "info"; text: string; detail?: string | null }>;
  blocking: number;
  info: number;
  clean: boolean;
};

export default function TaskLeftoversCard({ taskId, skip = false }: { taskId: string; skip?: boolean }) {
  const view = useQuery(
    api.taskLeftovers.forTask,
    skip ? "skip" : { taskId: taskId as never }
  ) as LeftoverView | null | undefined;

  // No row, nothing left over, or still loading: the task's own flow strip and
  // messages already say what it did, so the card stays out of the way.
  if (!view || view.items.length === 0) return null;

  const tone = view.blocking === 0 ? "Nothing needs you" : view.blocking === 1 ? "1 needs you" : `${view.blocking} need you`;
  // A file that never landed on a finished run has no approval behind it: the
  // backend refuses a new one for a terminal task, so say what to do instead of
  // leaving the user looking for a card that cannot exist.
  const neverLanded = view.items.some((item) => item.kind === "file_change" && item.level === "info");
  return (
    <section aria-label="Still open" className="rounded-xl border border-line bg-panel-2 p-3.5">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-[13px] font-medium text-ink-2">Still open</p>
        <StatusTag tone={view.blocking === 0 ? "neutral" : "warn"}>{tone}</StatusTag>
      </div>
      <ul className="mt-2 space-y-1.5">
        {view.items.map((item, index) => (
          <li key={`${item.kind}-${index}`} className="flex items-start gap-2">
            <span
              aria-hidden="true"
              className={`mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full ${item.level === "blocking" ? "bg-warn" : "bg-ink-3"}`}
            />
            <div className="min-w-0">
              <p className="text-[14px] leading-relaxed text-ink">{item.text}</p>
              {item.detail ? (
                <p className="truncate text-[12px] text-ink-3" title={item.detail}>
                  {item.detail}
                </p>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {neverLanded ? (
        <p className="mt-2 text-[12px] text-ink-3">
          The run ended before its apply gate asked, so no approval is waiting. Retry the task, or ask again in the
          thread, to land them.
        </p>
      ) : null}
    </section>
  );
}
