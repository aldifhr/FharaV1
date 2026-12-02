
import { useQuery } from "@fhara/runtime/react";
import { api } from "@fhara/runtime/api";
import { ArrowUpRight, Bell } from "lucide-react";
import { Link } from "@/lib/spaRouter";
import { roleLabel } from "@/lib/agentRoles";
import { timeAgo } from "@/lib/format";
import { NEEDS_YOU_KIND_LABEL } from "@/lib/needsYouKind";
import { threadPath } from "@/lib/threadTree";
import { useUiPref } from "@/lib/uiPrefs";
import { popoverClass, usePopover } from "../shell/usePopover";
import { ICON_STROKE } from "./SidebarNav";

/** Rows the bubble lists; past this it defers to the Inbox. */
const BELL_ROWS = 6;

/** One item waiting on the user: what it is, the thread it opens. */
type NeedsYouRow = {
  key: string;
  kind: string;
  title: string;
  agentRole: string | null;
  note: string | null;
  projectId: string;
  projectName: string;
  taskId: string | null;
  at: number;
};

const ROW =
  "flex items-start gap-2.5 px-3.5 py-2 outline-none transition-colors hover:bg-hover focus-visible:bg-hover";
const FOOT =
  "flex items-center gap-1.5 px-3.5 py-2 text-[12px] font-medium text-ink-2 outline-none transition-colors hover:bg-hover hover:text-ink focus-visible:bg-hover";

/**
 * The sidebar header's bell. Its count is what arrived in the scope the column
 * shows since the Inbox was last cleared, and a click opens the bubble listing
 * those items (each row opens its thread) instead of leaving the page for
 * /inbox; the bubble's foot opens the whole Inbox, where "Clear all" empties
 * this count on this device.
 *
 * The wrapper is not positioned on purpose: the bubble is placed against the
 * header row (Sidebar.tsx), so it drops inside the column's padding instead of
 * hanging off the bell and covering the project rail beside it.
 */
export default function AttentionBell({
  project,
  onNavigate,
}: {
  project?: { _id: string; name?: string } | null;
  onNavigate?: () => void;
}) {
  const needs = useQuery(api.shell.needsYou, project ? { projectId: project._id as never } : {}) as
    | { items: NeedsYouRow[]; total: number }
    | undefined;
  const [clearedAt, setClearedAt] = useUiPref("attentionClearedAt");
  const fresh = (needs?.items ?? []).filter((item) => item.at > clearedAt);
  const rows = fresh.slice(0, BELL_ROWS);
  const total = fresh.length;
  const inboxHref = project ? `/inbox?project=${project._id}` : "/inbox";
  const pop = usePopover();
  const close = () => {
    pop.setOpen(false);
    onNavigate?.();
  };

  return (
    <div className="shrink-0" ref={pop.ref}>
      <button
        type="button"
        onClick={pop.toggle}
        aria-expanded={pop.open}
        aria-label={total > 0 ? `Needs you: ${total}` : "Needs you"}
        title={project ? "Needs you in this project" : "Needs you"}
        className="relative flex h-8 w-8 items-center justify-center rounded-field text-ink-2 outline-none transition-colors hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-brand/40"
      >
        <Bell size={17} strokeWidth={ICON_STROKE} aria-hidden="true" />
        {total > 0 && (
          <span
            aria-hidden="true"
            className="absolute -right-0.5 -top-0.5 min-w-[14px] rounded-[5px] border border-warn/40 bg-panel-2 px-[3px] text-center font-mono text-[9.5px] font-semibold leading-[13px] tabular-nums text-warn"
          >
            {total > 9 ? "9+" : total}
          </span>
        )}
      </button>

      {pop.open && (
        <div className={`${popoverClass} inset-x-0 top-full`}>
          <div className="flex items-baseline justify-between gap-2 px-3.5 pb-1.5 pt-2.5">
            <p className="text-caption">Needs you</p>
            <p className="text-[11px] tabular-nums text-ink-3">
              {total > 0 ? `${total} waiting` : "All clear"}
            </p>
          </div>
          {needs === undefined ? (
            <p className="px-3.5 pb-2 text-[12.5px] text-ink-3">Loading…</p>
          ) : rows.length === 0 ? (
            <p className="px-3.5 pb-2 text-[12.5px] text-ink-3">Nothing new needs your decision.</p>
          ) : (
            <ul className="shell-scroll max-h-80 overflow-y-auto">
              {rows.map((item) => {
                // The project name is left out when the bell already shows one
                // project, so the role and the note ("3 files ready") keep room.
                const meta = [
                  NEEDS_YOU_KIND_LABEL[item.kind] ?? item.kind,
                  project ? null : item.projectName,
                  item.agentRole ? roleLabel(item.agentRole) : null,
                  item.note,
                ]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <li key={item.key}>
                    <Link
                      href={threadPath(item.projectId, { taskId: item.taskId, conversationId: null })}
                      onClick={close}
                      className={ROW}
                    >
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="truncate text-[13px] font-medium leading-tight text-ink">
                          {item.title}
                        </span>
                        <span className="truncate text-[11px] leading-tight text-ink-3">{meta}</span>
                      </span>
                      <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-ink-3">
                        {timeAgo(item.at)}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="border-t border-line">
            <Link href={inboxHref} onClick={close} className={FOOT}>
              Open Inbox
              <ArrowUpRight size={13} aria-hidden="true" className="shrink-0 text-ink-3" />
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
