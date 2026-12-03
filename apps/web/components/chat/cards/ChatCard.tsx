
import type { ReactNode } from "react";
import { useQuery } from "convex/react";
import { api } from "../../../../api/functions/_generated/api";
import { ArrowUpRight, Users } from "lucide-react";
import type {
  AssignmentCardData,
  ChangesCardData,
  OptionsCardData,
  PlanCardData,
  PushCardData,
  QaCardData,
  SideEffectCardData,
  VerificationCardData,
} from "@/api/functions/cardTypes";
import { ROLE_COLORS, roleKeyForMention, roleLabel, NEUTRAL_MENTION_COLOR } from "@/lib/agentRoles";
import { cardRendererFor, type CardRenderer } from "@/lib/threadCards";
import { useCardSurface } from "./CardContext";
import ChangesCard from "./ChangesCard";
import OptionsCard from "./OptionsCard";
import PlanCard from "./PlanCard";
import PushCard from "./PushCard";
import QaCard from "./QaCard";
import SideEffectCard from "./SideEffectCard";
import VerificationCard from "./VerificationCard";
import { CARD_DIVIDER, CARD_SURFACE, MUTED, RoleAvatar } from "./primitives";

export type MessageCard = { kind: string; data: any };

/**
 * What draws each card (`lib/threadCards` decides which kind reaches which
 * renderer and on which surface, and a kind without a renderer fails
 * typecheck and its test).
 */
const RENDERERS: Record<CardRenderer, (data: any) => ReactNode> = {
  assignment: (data) => <AssignmentCard data={data as AssignmentCardData} />,
  verification: (data) => <VerificationCard data={data as VerificationCardData} />,
  qa: (data) => <QaCard data={data as QaCardData} />,
  push: (data) => <PushCard data={data as PushCardData} />,
  changes: (data) => <ChangesCard data={data as ChangesCardData} />,
  plan: (data) => <PlanCard data={data as PlanCardData} />,
  side_effect: (data) => <SideEffectCard data={data as SideEffectCardData} />,
  options: (data) => <OptionsCard data={data as OptionsCardData} />,
};

/**
 * The single renderer for `messages.card` (plan 019). Unknown kinds render
 * nothing, so an older client never breaks on a newer card.
 */
export default function ChatCard({ card }: { card: MessageCard | undefined | null }) {
  const surface = useCardSurface();
  if (!card || typeof card !== "object" || !card.data) return null;
  const renderer = cardRendererFor(card.kind, surface.surface);
  if (!renderer) return null;
  return <>{RENDERERS[renderer](card.data)}</>;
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
