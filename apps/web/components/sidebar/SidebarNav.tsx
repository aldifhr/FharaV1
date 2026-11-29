
import { Link } from "@/lib/spaRouter";
import { createPortal } from "react-dom";
import { useEffect, useRef, useState, type ComponentType } from "react";
import { useQuery } from "@fhara/runtime/react";
import { api } from "@fhara/runtime/api";
import { readUiPref } from "@/lib/uiPrefs";

export type NavIcon = ComponentType<{ size?: number; strokeWidth?: number; className?: string }>;

const ICON_SIZE = 17;
export const ICON_STROKE = 1.7;

const rowBase =
  "relative flex h-9 w-full min-w-0 items-center gap-2.5 rounded-field px-2.5 text-[13.5px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-brand/40";
const rowIdle = "text-ink-2 hover:bg-hover hover:text-ink";
const rowActive = "bg-brand-soft font-medium text-brand";

function ActiveBar() {
  return <span aria-hidden="true" className="absolute left-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-r-full bg-brand" />;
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
        <span className="rounded-md bg-warn-soft px-1.5 py-px text-[11px] font-semibold tabular-nums text-warn">{count}</span>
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

/** Collapsed rail item: a filled active tile with a hover/focus tooltip in a portal. */
export function RailItem({
  icon: Icon,
  label,
  href,
  onClick,
  active = false,
  dot = false,
  buttonRef,
  expanded,
}: {
  icon: NavIcon;
  label: string;
  href?: string;
  onClick?: () => void;
  active?: boolean;
  dot?: boolean;
  buttonRef?: React.Ref<HTMLButtonElement>;
  expanded?: boolean;
}) {
  const [tip, setTip] = useState<{ x: number; y: number } | null>(null);
  const show = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    setTip({ x: r.right + 12, y: r.top + r.height / 2 });
  };
  const common = {
    "aria-label": label,
    onMouseEnter: (e: React.MouseEvent<HTMLElement>) => show(e.currentTarget),
    onMouseLeave: () => setTip(null),
    onFocus: (e: React.FocusEvent<HTMLElement>) => show(e.currentTarget),
    onBlur: () => setTip(null),
    className: `group relative flex h-11 w-11 shrink-0 items-center justify-center rounded-[13px] outline-none transition-all focus-visible:ring-2 focus-visible:ring-brand/50 ${
      active
        ? "bg-brand text-brand-ink shadow-[0_6px_14px_-6px_rgb(109_94_252_/_0.7)]"
        : "text-ink-2 hover:bg-hover hover:text-ink"
    }`,
  };
  const inner = (
    <>
      <Icon size={19} strokeWidth={ICON_STROKE} />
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
            className="pointer-events-none fixed z-[80] -translate-y-1/2 whitespace-nowrap rounded-lg border border-line bg-panel px-2.5 py-1.5 text-[12px] font-medium text-ink shadow-pop"
            style={{ left: tip.x, top: tip.y }}
          >
            <span aria-hidden="true" className="absolute -left-1 top-1/2 h-2 w-2 -translate-y-1/2 rotate-45 border-b border-l border-line bg-panel" />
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
  onNavigate,
}: {
  icon: NavIcon;
  active: boolean;
  rail: boolean;
  onNavigate?: () => void;
}) {
  const needs = useQuery(api.shell.needsYou, {});
  useAttentionNotification(needs?.total);
  const total = needs?.total ?? 0;
  return rail ? (
    <RailItem icon={icon} label={total ? `Inbox (${total})` : "Inbox"} href="/inbox" active={active} dot={total > 0} onClick={onNavigate} />
  ) : (
    <NavRow icon={icon} label="Inbox" href="/inbox" active={active} count={total} onClick={onNavigate} />
  );
}
