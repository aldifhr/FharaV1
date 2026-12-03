
import { Link } from "@/lib/spaRouter";
import { createPortal } from "react-dom";
import { useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { useQuery } from "convex/react";
import { api } from "../../../api/functions/_generated/api";
import { readUiPref } from "@/lib/uiPrefs";

export type NavIcon = ComponentType<{ size?: number; strokeWidth?: number; className?: string }>;

const ICON_SIZE = 16;
export const ICON_STROKE = 1.7;

// A nav row is a place to go and it shares the column with the thread list, so
// it stays compact: 32px tall, 13px label. The lists underneath (needs you,
// team, projects) keep their own compact rows.
const rowBase =
  "relative flex h-8 w-full min-w-0 items-center gap-2.5 rounded-card px-2.5 text-[13px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-brand/40";
const rowIdle = "text-ink-2 hover:bg-hover hover:text-ink";
const rowActive = "bg-hover font-medium text-ink";

function ActiveBar() {
  return <span aria-hidden="true" className="absolute inset-y-1 left-0 w-[2px] rounded-full bg-brand" />;
}

/** One nav row in the expanded sidebar: line icon, label, optional right-aligned count. */
export function NavRow({
  icon: Icon,
  label,
  href,
  onClick,
  active = false,
  count,
  buttonRef,
  expanded,
}: {
  icon: NavIcon;
  label: string;
  href?: string;
  onClick?: () => void;
  active?: boolean;
  count?: number;
  buttonRef?: React.Ref<HTMLButtonElement>;
  expanded?: boolean;
}) {
  const inner = (
    <>
      {active && <ActiveBar />}
      <Icon size={ICON_SIZE} strokeWidth={ICON_STROKE} className={active ? "text-brand" : "text-ink-3"} />
      <span className="min-w-0 flex-1 truncate text-left">{label}</span>
      {count !== undefined && count > 0 && (
        <span className="shrink-0 font-mono text-[12px] font-medium tabular-nums text-ink-3">{count}</span>
      )}
    </>
  );
  const className = `${rowBase} ${active ? rowActive : rowIdle}`;
  return href ? (
    <Link href={href} onClick={onClick} aria-current={active ? "page" : undefined} className={className}>
      {inner}
    </Link>
  ) : (
    <button type="button" ref={buttonRef} onClick={onClick} aria-expanded={expanded} className={className}>
      {inner}
    </button>
  );
}

/**
 * One tile in the icon rail, with its hover/focus tooltip in a portal.
 * `variant="tile"` draws a project instead of a line icon; `badge` is the
 * count of things waiting for the user there.
 */
export function RailItem({
  icon: Icon,
  tile,
  label,
  href,
  onClick,
  active = false,
  dot = false,
  badge,
  variant = "icon",
  surfaceClass,
  buttonRef,
  expanded,
}: {
  icon?: NavIcon;
  tile?: ReactNode;
  label: string;
  href?: string;
  onClick?: () => void;
  active?: boolean;
  dot?: boolean;
  badge?: number;
  variant?: "icon" | "tile";
  /** Overrides the default active/idle surface, e.g. a per-project tile tone. */
  surfaceClass?: string;
  buttonRef?: React.Ref<HTMLButtonElement>;
  expanded?: boolean;
}) {
  const [tip, setTip] = useState<{ x: number; y: number } | null>(null);
  const show = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    setTip({ x: r.right + 12, y: r.top + r.height / 2 });
  };
  const box = variant === "tile" ? "h-11 w-11 rounded-card" : "h-10 w-10 rounded-field";
  const state =
    surfaceClass ??
    (active
      ? variant === "tile"
        ? "bg-panel text-ink ring-1 ring-line-strong"
        : "bg-brand text-brand-ink"
      : "text-ink-2 hover:bg-hover hover:text-ink");
  const common = {
    "aria-label": label,
    onMouseEnter: (e: React.MouseEvent<HTMLElement>) => show(e.currentTarget),
    onMouseLeave: () => setTip(null),
    onFocus: (e: React.FocusEvent<HTMLElement>) => show(e.currentTarget),
    onBlur: () => setTip(null),
    className: `group relative flex shrink-0 items-center justify-center outline-none transition-colors ${box} ${state}`,
  };
  const inner = (
    <>
      {tile ?? (Icon ? <Icon size={19} strokeWidth={ICON_STROKE} /> : null)}
      {typeof badge === "number" && badge > 0 && (
        // A count, not a pill (ui rules): a square-cornered marker in the
        // project list's own style, sitting on the tile's corner.
        <span className="absolute -right-0.5 -top-0.5 rounded-[5px] border border-warn/40 bg-panel px-1 font-mono text-[10px] font-semibold leading-[14px] tabular-nums text-warn">
          {badge > 9 ? "9+" : badge}
        </span>
      )}
      {dot && <span aria-hidden="true" className="absolute right-2.5 top-2.5 h-1.5 w-1.5 rounded-full bg-warn ring-2 ring-panel" />}
    </>
  );
  return (
    <>
      {href ? (
        <Link href={href} aria-current={active ? "page" : undefined} onClick={onClick} {...common}>
          {inner}
        </Link>
      ) : (
        <button type="button" ref={buttonRef} onClick={onClick} aria-expanded={expanded} {...common}>
          {inner}
        </button>
      )}
      {tip &&
        typeof document !== "undefined" &&
        createPortal(
          <span
            role="tooltip"
            className="pointer-events-none fixed z-[80] -translate-y-1/2 whitespace-nowrap rounded-field border border-line bg-panel px-2 py-1 text-[11.5px] font-medium text-ink shadow-pop"
            style={{ left: tip.x, top: tip.y }}
          >
            {label}
          </span>,
          document.body,
        )}
    </>
  );
}

/**
 * Settings → Devices: a desktop notification when the "needs you" count
 * goes up while this window is in the background. Off unless the user
 * turned it on (and the browser granted permission).
 */
function useAttentionNotification(total: number | undefined) {
  const previous = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (total === undefined) return;
    const before = previous.current;
    previous.current = total;
    if (before === undefined || total <= before) return;
    if (!readUiPref("notifyAttention")) return;
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    if (document.visibilityState === "visible" && document.hasFocus()) return;
    try {
      const note = new Notification("Fhara", {
        body: total === 1 ? "1 thing needs you" : `${total} things need you`,
        tag: "fhara-needs-you",
      });
      note.onclick = () => {
        window.focus();
        window.location.assign("/inbox");
      };
    } catch {
      /* notifications unavailable */
    }
  }, [total]);
}

/** The "needs you" total for the Inbox row (count) and rail (dot); also drives the desktop notification. */
export function InboxNav({
  icon,
  active,
  rail,
  href = "/inbox",
  projectId,
  onNavigate,
}: {
  icon: NavIcon;
  active: boolean;
  rail: boolean;
  /** The workspace column opens the inbox scoped to the project the rail has open. */
  href?: string;
  /** Same scope for the count, so the number matches the list it opens. */
  projectId?: string;
  onNavigate?: () => void;
}) {
  const needs = useQuery(api.shell.needsYou, projectId ? { projectId: projectId as never } : {});
  useAttentionNotification(needs?.total);
  const total = needs?.total ?? 0;
  return rail ? (
    <RailItem icon={icon} label={total ? `Inbox (${total})` : "Inbox"} href={href} active={active} dot={total > 0} onClick={onNavigate} />
  ) : (
    <NavRow icon={icon} label="Inbox" href={href} active={active} count={total} onClick={onNavigate} />
  );
}
