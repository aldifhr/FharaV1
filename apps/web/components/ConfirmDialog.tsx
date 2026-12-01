import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { RotateCcw, Square, Trash2 } from "lucide-react";

export type ConfirmRequest = {
  title: string;
  message: string;
  confirmLabel?: string;
  /** "stop" for stopping a running task; default is the delete trash can. */
  icon?: "trash" | "stop" | "restore";
  /** "neutral" for a reversible action (restore a version); default red. */
  tone?: "danger" | "neutral";
};

export default function ConfirmDialog({
  request,
  pending,
  onCancel,
  onConfirm,
}: {
  request: ConfirmRequest | null;
  pending?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const [mounted, setMounted] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const open = request !== null;

  useEffect(() => {
    setMounted(true);
  }, []);

  // Focus Cancel on open, restore focus on close, and own Escape (capture
  // phase) so it doesn't also close a Modal underneath.
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const t = setTimeout(() => cancelRef.current?.focus(), 0);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        e.preventDefault();
        if (!pending) onCancel();
        return;
      }
      if (e.key !== "Tab") return;
      const panel = panelRef.current;
      const items = Array.from(
        panel?.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      );
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (!panel?.contains(active)) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      clearTimeout(t);
      window.removeEventListener("keydown", onKey, true);
      previous?.focus?.();
    };
  }, [open, pending, onCancel]);

  if (!mounted) return null;

  return createPortal(
    <AnimatePresence>
      {request && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          className="fixed inset-0 z-[60] flex items-center justify-center bg-scrim p-4 backdrop-blur-[2px]"
          role="alertdialog"
          aria-modal="true"
          aria-label={request.title}
          onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 6 }}
            transition={{ type: "spring", stiffness: 400, damping: 28 }}
            className="w-full max-w-sm rounded-panel border border-line bg-panel p-5 shadow-pop"
            onMouseDown={(e) => e.stopPropagation()}
            ref={panelRef}
          >
            <div className="flex items-center gap-3">
              <span
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-card ${
                  request.tone === "neutral" ? "bg-hover text-ink" : "bg-danger/10 text-danger"
                }`}
              >
                {request.icon === "stop" ? <Square size={16} /> : request.icon === "restore" ? <RotateCcw size={16} /> : <Trash2 size={18} />}
              </span>
              <h2 className="font-semibold text-ink">{request.title}</h2>
            </div>
            <p className="mt-3 text-sm leading-5 text-ink-2">{request.message}</p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                ref={cancelRef}
                type="button"
                onClick={onCancel}
                disabled={pending}
                className="rounded-field bg-hover px-4 py-2 text-sm font-medium text-ink-2 outline-none transition hover:text-ink disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={onConfirm}
                disabled={pending}
                className={
                  request.tone === "neutral"
                    ? "rounded-field bg-ink px-4 py-2 text-sm font-semibold text-canvas outline-none transition hover:opacity-90 disabled:opacity-50"
                    : "rounded-field bg-danger px-4 py-2 text-sm font-semibold text-canvas outline-none transition hover:opacity-90 disabled:opacity-50"
                }
              >
                {pending ? "Working…" : request.confirmLabel ?? "Delete"}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
