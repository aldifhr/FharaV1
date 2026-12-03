import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { Check, ListChecks } from "lucide-react";
import { api } from "../../../../api/functions/_generated/api";
import type { Id } from "../../../../api/functions/_generated/dataModel";
import type { OptionsCardData } from "@/api/functions/cardTypes";
import { roleLabel } from "@/lib/agentRoles";
import { useToast } from "../../Toasts";
import { BTN_PRIMARY, BTN_TEXT, CARD_DIVIDER, CardHeader, CardShell, IconTile, MUTED } from "./primitives";
import { StatusTag } from "../../ui/status-tag";

const STATUS_WORD = {
  pending: { tone: "warn", label: "Needs your pick" },
  answered: { tone: "ok", label: "Answered" },
  auto: { tone: "ok", label: "Auto-picked" },
  cancelled: { tone: "neutral", label: "Withdrawn" },
} as const;

type ReviewOption = {
  id: string;
  title: string;
  note?: string | null;
  reference?: boolean;
  markdown?: string | null;
  imageUrl?: string | null;
};

type Draft = { pickedIds: string[]; notes: Array<{ optionId: string; note: string }>; none?: boolean };

/**
 * Options review card (show_options): the agent asks the user to pick between
 * the options it rendered. Reads the review row live
 * (`optionReviews.get`), so an answer — including an auto-pick when the
 * project skips reviews for that role — shows on the same card. The pick
 * stays local until "Send pick": closing the thread leaves the review
 * pending. An html option shows the PNG the worker rendered for it; the raw
 * page is never drawn here.
 */
export default function OptionsCard({ data }: { data: OptionsCardData }) {
  const toast = useToast();
  const reviewId = data.reviewId as Id<"optionReviews">;
  const view = useQuery(api.optionReviews.get, { reviewId });
  const submit = useMutation(api.optionReviews.submit);
  const [picked, setPicked] = useState<string[]>([]);
  const [sending, setSending] = useState(false);

  if (!view) return null;
  const status = String(view.status ?? "pending") as keyof typeof STATUS_WORD;
  const word = STATUS_WORD[status] ?? STATUS_WORD.pending;
  const pending = status === "pending";
  const options: ReviewOption[] = Array.isArray(view.options) ? view.options : [];
  const chosen: string[] = pending ? picked : (view.response?.pickedIds ?? []);
  const answerNote =
    status === "cancelled"
      ? `The agent withdrew this review${view.cancelReason ? `: ${view.cancelReason}` : "."}`
      : !pending && view.decidedBy === "auto"
        ? "Reviews are skipped for this role, so the recommended option was picked automatically."
        : null;

  const toggle = (id: string) =>
    setPicked((prev) => (prev.includes(id) ? prev.filter((each) => each !== id) : [...prev, id]));

  const send = async (draft: Draft) => {
    setSending(true);
    try {
      await submit({ reviewId, revision: view.revision, draft });
    } catch (err) {
      toast("error", "Couldn't send your pick", err instanceof Error ? err.message : "Please try again.");
    } finally {
      setSending(false);
    }
  };

  return (
    <CardShell
      className="max-w-xl"
      header={
        <CardHeader
          icon={
            <IconTile tone="warn">
              <ListChecks size={15} />
            </IconTile>
          }
          title={view.title}
          subtitle={[roleLabel(view.role), `${view.purpose} review`].filter(Boolean).join(" · ")}
          pill={<StatusTag tone={word.tone}>{word.label}</StatusTag>}
        />
      }
      actions={
        pending ? (
          <>
            <button
              type="button"
              disabled={sending || picked.length === 0}
              onClick={() => void send({ pickedIds: picked, notes: [] })}
              className={BTN_PRIMARY}
            >
              {sending ? "Sending…" : "Send pick"}
            </button>
            <button
              type="button"
              disabled={sending}
              onClick={() => void send({ pickedIds: [], notes: [], none: true })}
              className={BTN_TEXT}
            >
              None of these
            </button>
            <span className={`ml-auto text-[12px] ${MUTED}`}>Nothing is sent until you pick.</span>
          </>
        ) : undefined
      }
    >
      {view.note && <p className={`px-4 pb-2 text-[12px] ${MUTED}`}>{view.note}</p>}
      <ul className={`border-t ${CARD_DIVIDER}`}>
        {options.map((option) => {
          const isPicked = chosen.includes(option.id);
          const pickable = pending && !option.reference;
          const body = option.note ?? option.markdown ?? "";
          return (
            <li key={option.id} className={`border-b last:border-b-0 ${CARD_DIVIDER}`}>
              <button
                type="button"
                disabled={!pickable || sending}
                aria-pressed={pickable ? isPicked : undefined}
                onClick={() => toggle(option.id)}
                className={`w-full px-4 py-2.5 text-left outline-none transition focus-visible:ring-2 focus-visible:ring-ink/30 ${
                  pickable ? "hover:bg-hover" : "cursor-default"
                }`}
              >
                {option.imageUrl && (
                  <img
                    src={option.imageUrl}
                    alt=""
                    className="mb-2 w-full rounded-lg border border-line object-cover"
                  />
                )}
                <span className="flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[10px] font-semibold ${
                      isPicked ? "border-brand bg-brand text-canvas" : "border-line-strong text-ink-3"
                    }`}
                  >
                    {isPicked ? <Check size={11} strokeWidth={3} /> : option.id}
                  </span>
                  <span className="min-w-0 flex-1 break-words text-[13px] font-semibold text-ink">{option.title}</span>
                  {view.recommended === option.id && (
                    <span className={`text-[11px] font-medium ${MUTED}`}>Recommended</span>
                  )}
                  {option.reference && <span className={`text-[11px] font-medium ${MUTED}`}>Reference</span>}
                </span>
                {body && (
                  <span className={`mt-1 block whitespace-pre-wrap break-words text-[12px] ${MUTED}`}>{body}</span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
      {answerNote && (
        <p className={`border-t px-4 py-2.5 text-[12px] ${CARD_DIVIDER} ${MUTED}`}>{answerNote}</p>
      )}
    </CardShell>
  );
}
