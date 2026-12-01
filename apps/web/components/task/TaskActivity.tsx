/**
 * The right dock's Activity tab: a read-only command/tool log from the task's
 * persisted events. It is deliberately not called "Terminal" — Fhara's shell
 * runs in the worker, and a live terminal would need a new web/worker route.
 */
import { useQuery } from "@fhara/runtime/react";
import { api } from "@fhara/runtime/api";
import { clockTime } from "@/lib/format";

const WINDOW = 200;

function detailOf(payload: unknown): string | null {
  if (payload === undefined || payload === null) return null;
  try {
    const text = JSON.stringify(payload, null, 2);
    return text && text !== "{}" ? text : null;
  } catch {
    return null;
  }
}

export default function TaskActivity({ taskId }: { taskId: string }) {
  const events = useQuery(api.taskEvents.listByTask, { taskId: taskId as never });
  const rows = [...(events ?? [])].reverse().slice(-WINDOW);

  return (
    <div className="shell-scroll h-0 min-h-0 flex-1 overflow-y-auto px-5 py-5">
      <p className="mb-3 text-[12px] text-ink-3">
        Newest last · {rows.length} {rows.length === 1 ? "event" : "events"} from this task's run.
      </p>
      {events === undefined ? (
        <p className="text-[13px] text-ink-3">Loading activity…</p>
      ) : rows.length === 0 ? (
        <p className="text-[13px] text-ink-3">No events recorded yet.</p>
      ) : (
        <ol className="space-y-2 border-l border-line pl-4">
          {rows.map((event) => {
            const detail = detailOf((event as { payload?: unknown }).payload);
            return (
              <li key={(event as { _id: string })._id} className="relative text-[13px]">
                <span aria-hidden className="absolute -left-[21px] top-2 h-1.5 w-1.5 rounded-full bg-line-strong" />
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="font-mono text-[11px] text-ink-3">{clockTime((event as { createdAt: number }).createdAt)}</span>
                  <span className="text-ink">{(event as { type: string }).type}</span>
                </div>
                {(event as { message?: string }).message && (
                  <p className="mt-0.5 break-words text-ink-2">{(event as { message: string }).message}</p>
                )}
                {detail && (
                  <details className="mt-1">
                    <summary className="cursor-pointer text-[12px] text-ink-3">Details</summary>
                    <pre className="mt-1 max-h-56 overflow-auto rounded-lg bg-inset p-2 text-[11px] leading-relaxed text-ink-2">{detail}</pre>
                  </details>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
