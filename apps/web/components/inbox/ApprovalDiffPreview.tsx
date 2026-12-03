import { useMemo, useState } from "react";
import { useQuery } from "convex/react";
import { api } from "../../../api/functions/_generated/api";
import DiffCard, { countLines } from "@/components/DiffCard";
import {
  approvalFilePaths,
  approvalHasSecretFinding,
  approvalMetricLabel,
  approvalPayloadObject,
  newestApprovalFileChanges,
} from "@/lib/inboxApprovalPreview";

const MAX_PREVIEW_FILES = 30;

export default function ApprovalDiffPreview({ taskId, payload }: { taskId: string; payload: unknown }) {
  const [expanded, setExpanded] = useState(false);
  const rows = useQuery(api.fileChanges.listByTask, expanded ? { taskId: taskId as never } : "skip");
  const paths = approvalFilePaths(payload);
  const data = approvalPayloadObject(payload);
  const metrics = approvalPayloadObject(data?.metrics);
  const secretFindings = Array.isArray(data?.secretFindings) ? data.secretFindings : [];
  const hasSecretFlag = approvalHasSecretFinding(payload);

  const newest = useMemo(() => {
    return newestApprovalFileChanges(rows ?? [], paths);
  }, [rows, payload]);

  const lineTotals = newest.reduce(
    (total, row) => {
      const count = countLines(row.diff);
      return { added: total.added + count.added, removed: total.removed + count.removed };
    },
    { added: 0, removed: 0 }
  );

  return (
    <div className="mt-3 rounded-lg border border-line bg-inset">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-[12px] text-ink-2">
        <span>{paths.length || (rows?.length ?? 0)} files reported</span>
        {expanded && rows !== undefined && <span>+{lineTotals.added} / −{lineTotals.removed} lines</span>}
        {metrics && <span>Build: {approvalMetricLabel(metrics.build)} · Tests: {approvalMetricLabel(metrics.tests)} · QA: {approvalMetricLabel(metrics.qa)}</span>}
      </div>
      {hasSecretFlag && (
        <div role="alert" className="border-t border-danger/30 px-3 py-2 text-[12px] text-danger">
          <strong>Possible secret detected.</strong>
          {secretFindings.length > 0 && (
            <ul className="mt-1 list-disc pl-5">
              {secretFindings.map((item, index) => {
                const finding = approvalPayloadObject(item);
                const path = typeof finding?.filePath === "string" ? finding.filePath : "Staged files";
                const reasons = Array.isArray(finding?.reasons)
                  ? finding.reasons.filter((reason): reason is string => typeof reason === "string")
                  : [];
                return <li key={`${path}:${index}`}>{path}{reasons.length ? ` — ${reasons.join(", ")}` : ""}</li>;
              })}
            </ul>
          )}
        </div>
      )}
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
        className="w-full border-t border-line px-3 py-2 text-left text-[12.5px] font-medium text-ink-2 hover:bg-hover"
      >
        {expanded ? "Hide diff" : "Review file diffs"}
      </button>
      {expanded && (
        <div className="border-t border-line">
          {rows === undefined ? (
            <p role="status" className="px-3 py-3 text-[12px] text-ink-3">Loading diffs…</p>
          ) : newest.length === 0 ? (
            <p className="px-3 py-3 text-[12px] text-ink-3">Diffs are unavailable for this approval. Open the task to inspect changes.</p>
          ) : (
            <>
              {newest.slice(0, MAX_PREVIEW_FILES).map((row, index) => (
                <DiffCard
                  key={row.filePath}
                  variant="flush"
                  forceUnified
                  filePath={row.filePath}
                  diff={row.diff}
                  changeType={row.changeType}
                  expanded={index < 2}
                />
              ))}
              {newest.length > MAX_PREVIEW_FILES && (
                <p className="px-3 py-2 text-[12px] text-ink-3">
                  Showing {MAX_PREVIEW_FILES} of {newest.length} file diffs. Open the task to review the rest.
                </p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
