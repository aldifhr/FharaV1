import type { ReactNode } from "react";

/** One panel of the sheet: the shell's card, with its rows and no padding. */
export const PANEL = "overflow-hidden rounded-panel border border-line bg-panel shadow-card";

/** The row grid, shared by links and by the idle agents that are not links. */
export const ROW = "flex items-center gap-2.5 px-4 py-2";
export const ROW_LINK = `${ROW} outline-none transition-colors hover:bg-hover/40 focus-visible:bg-hover/40`;

/**
 * One block of a panel: its caption, the state beside it, an optional link
 * out, and the rows. Blocks inside one panel are separated by a single
 * hairline, so a panel reads as ruled paper rather than a stack of tiles.
 */
export function Block({
  label,
  note,
  action,
  children,
}: {
  label: string;
  note?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="min-w-0">
      <div className="flex items-baseline gap-2 px-4 pb-2 pt-3.5">
        <h2 className="text-caption shrink-0">{label}</h2>
        {note && <span className="min-w-0 truncate text-[11.5px] tabular-nums text-ink-3">{note}</span>}
        {action && (
          <span className="ml-auto shrink-0 text-[11.5px] font-medium text-ink-3 hover:text-ink">{action}</span>
        )}
      </div>
      {children}
    </section>
  );
}

/** The empty state of a block: one quiet sentence, no frame. */
export function Quiet({ children }: { children: ReactNode }) {
  return <p className="px-4 pb-4 text-[12.5px] leading-relaxed text-ink-3">{children}</p>;
}
