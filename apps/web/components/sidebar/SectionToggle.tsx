
import { ChevronRight, Plus } from "lucide-react";

/** Collapsible sidebar section header: "▸ Projects 5  +". */
export function SectionToggle({
  title,
  count,
  open,
  onToggle,
  onAdd,
  addLabel,
  chevron = true,
}: {
  title: string;
  count?: number;
  open: boolean;
  onToggle: () => void;
  onAdd?: () => void;
  addLabel?: string;
  chevron?: boolean;
}) {
  return (
    <div className="group/section flex h-8 items-center gap-1 pl-1.5 pr-1">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex min-w-0 flex-1 items-center gap-1.5 rounded-[5px] py-1 text-[12px] font-medium text-ink-3 outline-none transition-colors hover:text-ink focus-visible:ring-2 focus-visible:ring-brand/40"
      >
        {chevron && <ChevronRight size={12} className={`shrink-0 transition-transform ${open ? "rotate-90" : ""}`} aria-hidden="true" />}
        <span className="truncate">{title}</span>
      </button>
      {/* The count sits at the row's right edge, like every other list row. */}
      {count !== undefined && count > 0 && (
        <span className="shrink-0 font-mono text-[11.5px] tabular-nums text-ink-3">{count}</span>
      )}
      {onAdd && (
        <button
          type="button"
          onClick={onAdd}
          aria-label={addLabel ?? `Add to ${title}`}
          title={addLabel ?? `Add to ${title}`}
          className="flex h-6 w-6 items-center justify-center rounded-[5px] text-ink-3 opacity-0 outline-none transition hover:bg-hover hover:text-ink focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-brand/40 group-hover/section:opacity-100 [@media(hover:none)]:opacity-100"
        >
          <Plus size={14} />
        </button>
      )}
    </div>
  );
}
