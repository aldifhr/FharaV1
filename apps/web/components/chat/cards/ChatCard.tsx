
import { useQuery } from "@fhara/runtime/react";
import { api } from "@fhara/runtime/api";
import { ArrowUpRight, Users } from "lucide-react";
import type {
  AssignmentCardData,
  ChangesCardData,
  PlanCardData,
  PushCardData,
  QaCardData,
  SideEffectCardData,
  VerificationCardData,
} from "@/api/functions/cardTypes";
import { ROLE_COLORS, roleKeyForMention, roleLabel, NEUTRAL_MENTION_COLOR } from "@/lib/agentRoles";
import { useCardSurface } from "./CardContext";
import ChangesCard from "./ChangesCard";
import PlanCard from "./PlanCard";
import PushCard from "./PushCard";
import QaCard from "./QaCard";
import SideEffectCard from "./SideEffectCard";
import VerificationCard from "./VerificationCard";
import { CARD_DIVIDER, CARD_SURFACE, MUTED, RoleAvatar } from "./primitives";

export type MessageCard = { kind: string; data: any };

/**
 * The single renderer for `messages.card` (plan 019). Unknown kinds render
 * nothing, so an older client never breaks on a newer card.
 */
export default function ChatCard({ card }: { card: MessageCard | undefined | null }) {
  const surface = useCardSurface();
  if (!card || typeof card !== "object" || !card.data) return null;
  switch (card.kind) {
    case "assignment":
      return <AssignmentCard data={card.data as AssignmentCardData} />;
    case "verification":
      // Verification output is detailed and belongs in the task thread;
      // the project chat shows the task card and approvals instead.
      return surface.surface === "task-thread" ? <VerificationCard data={card.data as VerificationCardData} /> : null;
    case "qa":
      return <QaCard data={card.data as QaCardData} />;
    case "push":
      return <PushCard data={card.data as PushCardData} />;
    case "changes":
      return <ChangesCard data={card.data as ChangesCardData} />;
    case "plan":
      return <PlanCard data={card.data as PlanCardData} />;
    case "side_effect":
      return <SideEffectCard data={card.data as SideEffectCardData} />;
    default:
      return null;
  }
}

/** Live completed/total subtasks for the assigned task; nothing before a plan exists. */
function AssignmentProgress({ taskId }: { taskId: string | undefined }) {
  const live = useQuery(api.executionView.liveSteps, taskId ? { taskId: taskId as never } : "skip");
  const done = live?.progress?.done ?? 0;
  const total = live?.progress?.total ?? 0;
  if (!taskId || !live || total === 0) return null;
  const pct = Math.round((done / total) * 100);
  return (
    <div className="border-t border-line px-4 py-2.5">
      <div className="flex items-center justify-between gap-2 text-[11px] text-ink-3">
        <span className="font-semibold uppercase tracking-wide">Progress</span>
        <span className="tabular-nums">
          {done}/{total} · {pct}%
        </span>
      </div>
      <div
        role="progressbar"
        aria-label="Task progress"
        aria-valuenow={done}
        aria-valuemin={0}
        aria-valuemax={total}
        className="mt-1.5 h-[3px] overflow-hidden rounded-full bg-line"
      >
        <div className="h-full rounded-full bg-brand transition-[width] duration-300" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/**
 * The task card the CTO posts when it assigns work. On a surface that has
 * the live task it is the full task card (status, owners, branch,
 * progress); otherwise the assignment as recorded.
 */
function AssignmentCard({ data }: { data: AssignmentCardData }) {
  const surface = useCardSurface();
  const assignees = Array.isArray(data.assignees) ? data.assignees : [];
  return (
    <div className={`${CARD_SURFACE} max-w-xl`}>
      <div className="flex items-start gap-3 px-4 py-3.5">
        <span
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-field bg-brand-soft text-brand"
          aria-hidden="true"
        >
          <Users size={17} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-ink-3">Task assigned</p>
          <p className="mt-0.5 break-words text-[14px] font-semibold leading-snug text-ink" title={data.title}>
            {data.title}
          </p>
          {data.assignedBy && (
            <p className={`mt-1 text-[12px] ${MUTED}`}>
              Assigned by <span className="font-medium text-ink-2">{data.assignedBy}</span>
            </p>
          )}
        </div>
        {surface.onOpenTask && (
          <button
            type="button"
            onClick={() => surface.onOpenTask?.(data.taskId)}
            aria-label={`Open task ${data.title}`}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-field border border-line bg-panel px-2.5 text-[12px] font-medium text-ink-2 outline-none transition hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-ink/30"
          >
            Open
            <ArrowUpRight size={14} />
          </button>
        )}
      </div>
      <AssignmentProgress taskId={data.taskId} />
      {assignees.length > 0 && (
        <div className={`flex flex-wrap items-center gap-x-2 gap-y-1.5 border-t px-4 py-2.5 ${CARD_DIVIDER}`}>
          <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-3">Assignees</span>
          {assignees.map((assignee) => {
            const key = roleKeyForMention(assignee.role) ?? roleKeyForMention(roleLabel(assignee.role));
            return (
              <span
                key={assignee.agentId}
                title={assignee.name}
                className={`inline-flex items-center gap-1.5 rounded-md py-0.5 pl-0.5 pr-2 text-[12px] font-medium ring-1 ring-inset ${key ? ROLE_COLORS[key] : NEUTRAL_MENTION_COLOR}`}
              >
                <RoleAvatar role={assignee.role} size={18} />
                {roleLabel(assignee.role)}
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}
