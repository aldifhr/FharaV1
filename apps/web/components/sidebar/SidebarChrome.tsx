
import { Link } from "@/lib/spaRouter";
import { useEffect, useState } from "react";
import { PanelLeftClose, PanelLeftOpen, Search } from "lucide-react";
import { formatChord, matchesChord, useKeybindings } from "@/lib/keybindings";
import { ICON_STROKE, RailItem } from "./SidebarNav";

/**
 * App-wide chords that used to live on the icon rail: the command menu
 * (⌘K) and Settings. Both are rebindable in Settings → Keybindings.
 */
export function useShellChords(onCommand: () => void, onSettings: () => void): string {
  const bindings = useKeybindings();
  const [isMac, setIsMac] = useState(true);
  useEffect(() => {
    const platform = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ?? navigator.platform ?? "";
    const lower = platform.toLowerCase();
    setIsMac(["mac", "iphone", "ipad", "ipod"].some((token) => lower.includes(token)));
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (matchesChord(event, bindings.commandMenu)) {
        event.preventDefault();
        onCommand();
      } else if (matchesChord(event, bindings.openSettings)) {
        event.preventDefault();
        onSettings();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [bindings, onCommand, onSettings]);
  return formatChord(bindings.commandMenu, isMac);
}

const iconBtn =
  "flex h-8 w-8 shrink-0 items-center justify-center rounded-field text-ink-3 outline-none transition-colors hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-brand/40";

export function Logo({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <Link
      href="/"
      onClick={onNavigate}
      aria-label="Fhara home"
      className="group relative flex h-10 w-10 shrink-0 items-center justify-center rounded-[13px] bg-gradient-to-br from-brand to-brand-2 text-white shadow-[0_6px_14px_-6px_rgb(109_94_252_/_0.8)] outline-none transition-transform hover:-translate-y-px focus-visible:ring-2 focus-visible:ring-brand/50 focus-visible:ring-offset-2 focus-visible:ring-offset-panel"
    >
      <span aria-hidden="true" className="absolute inset-[3px] rounded-[10px] border border-white/25" />
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M12 3.5 4.5 12 12 20.5 19.5 12 12 3.5Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
        <path d="M12 3.5v17M4.5 12h15" stroke="currentColor" strokeWidth="1.4" />
        <circle cx="12" cy="12" r="2.2" fill="currentColor" />
      </svg>
    </Link>
  );
}

/** Top of the sidebar: logo and name, then the collapse button (desktop only). */
export function SidebarHeader({
  collapsed,
  onToggleCollapsed,
  onNavigate,
}: {
  collapsed: boolean;
  onToggleCollapsed?: () => void;
  onNavigate?: () => void;
}) {
  if (collapsed) {
    return (
      <div className="flex flex-col items-center gap-1">
        <Logo onNavigate={onNavigate} />
        {onToggleCollapsed && <RailItem icon={PanelLeftOpen} label="Expand sidebar" onClick={onToggleCollapsed} />}
      </div>
    );
  }
  return (
    <div className="flex h-10 items-center gap-2.5 px-1">
      <Logo onNavigate={onNavigate} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[15px] font-semibold leading-tight tracking-tight text-ink">Fhara</p>
        <p className="text-[11px] leading-tight text-ink-3">Console</p>
      </div>
      {onToggleCollapsed && (
        <button type="button" onClick={onToggleCollapsed} aria-label="Collapse sidebar" title="Collapse sidebar" className={`${iconBtn} max-[979px]:hidden`}>
          <PanelLeftClose size={16} strokeWidth={ICON_STROKE} />
        </button>
      )}
    </div>
  );
}

/** The search box: opens the command menu, with its chord as the hint. */
export function SearchBox({ chord, onOpen, rail = false, collapsed = false, onToggleCollapsed }: { chord: string; onOpen: () => void; rail?: boolean; collapsed?: boolean; onToggleCollapsed?: () => void }) {
  if (rail) return (
    <div className="flex flex-col items-center gap-1">
      <RailItem icon={Search} label={`Search (${chord})`} onClick={onOpen} />
      {collapsed && onToggleCollapsed && <RailItem icon={PanelLeftOpen} label="Expand sidebar" onClick={onToggleCollapsed} />}
    </div>
  );
  return (
    <div className="flex h-9 w-full items-center rounded-field border border-line bg-panel shadow-card transition-colors focus-within:border-brand/50 hover:border-line-strong">
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Search projects, tasks and agents (${chord})`}
        className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-l-field px-2.5 text-left text-[13.5px] text-ink-3 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand/40"
      >
        <Search size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate">Search anything</span>
        <kbd className="rounded-md border border-line bg-inset px-1.5 py-px font-sans text-[10.5px] font-medium text-ink-3">{chord}</kbd>
      </button>
      {onToggleCollapsed && (
        <button
          type="button"
          onClick={onToggleCollapsed}
          aria-label="Collapse sidebar"
          title="Collapse sidebar"
          className="mr-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-field text-ink-3 outline-none transition-colors hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-brand/40"
        >
          <PanelLeftClose size={16} strokeWidth={ICON_STROKE} />
        </button>
      )}
    </div>
  );
}
