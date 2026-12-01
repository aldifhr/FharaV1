import { X } from "lucide-react";
import { failureKindLabel } from "@/lib/failureKind";

/** A dismissible task.error line above the project chat timeline. */
export default function TaskErrorBanner({
  failureKind,
  message,
  onDismiss,
}: {
  failureKind?: string;
  message?: string;
  onDismiss: () => void;
}) {
  return (
    <div role="alert" className="mt-3 flex items-start gap-2 rounded-xl border border-danger/30 bg-danger/10 px-3 py-2 text-[14px] text-danger">
      <span className="min-w-0 flex-1 break-words">
        <span className="font-semibold">{failureKindLabel(failureKind)}:</span> {message ?? "Task failed to process."}
      </span>
      <button type="button" aria-label="Dismiss error" onClick={onDismiss} className="shrink-0 rounded-md p-1 hover:bg-danger/20">
        <X size={14} />
      </button>
    </div>
  );
}
