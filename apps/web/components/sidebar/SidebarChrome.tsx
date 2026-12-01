
import { Link } from "@/lib/spaRouter";
import { useEffect, useState } from "react";
import { useQuery } from "@fhara/runtime/react";
import { api } from "@fhara/runtime/api";
import { Bell, LayoutGrid, Search } from "lucide-react";
import { formatChord, matchesChord, useKeybindings } from "@/lib/keybindings";
import ProjectAvatar from "../shell/ProjectAvatar";
import { ICON_STROKE } from "./SidebarNav";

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

/** The single Overview entry: the rail's top tile is the brand-coloured grid button. */
export function Logo({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <Link
      href="/"
      onClick={onNavigate}
      aria-label="Overview · all projects"
      title="Overview · all projects"
      className="group relative flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-brand text-brand-ink outline-none transition-colors hover:bg-brand-hover focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:ring-offset-2 focus-visible:ring-offset-panel"
    >
      <LayoutGrid size={19} strokeWidth={ICON_STROKE} aria-hidden="true" />
    </Link>
  );
}

/**
 * Top of the sidebar column. Two scopes read differently: the Overview keeps
 * the app's name with a note that all projects are combined into one view (or
 * that it is narrowed to one); a project workspace takes the project's name.
 * The bell follows the same scope, so its count matches the list it opens.
 */
export function SidebarHeader({
  project,
  scope,
  meta,
  onNavigate,
}: {
  project?: { _id: string; name?: string } | null;
  scope: "overview" | "project";
  meta?: string;
  onNavigate?: () => void;
}) {
  const needs = useQuery(api.shell.needsYou, project ? { projectId: project._id as never } : {});
  const total = needs?.total ?? 0;
  const title = scope === "overview" ? "Fhara" : project?.name ?? "Fhara";
  return (
    <div className="flex h-10 min-w-0 items-center gap-2.5">
      <Link href="/" onClick={onNavigate} aria-label="Fhara home" className="shrink-0 rounded-field outline-none">
        <ProjectAvatar name={project?.name ?? "Fhara"} size={30} />
      </Link>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[15px] font-semibold leading-none tracking-[-0.02em] text-ink">{title}</p>
        {meta && <p className="mt-1.5 truncate text-[11.5px] leading-none text-ink-3">{meta}</p>}
      </div>
      <Link
        href={project ? `/inbox?project=${project._id}` : "/inbox"}
        onClick={onNavigate}
        aria-label={total > 0 ? `Needs you: ${total}` : "Needs you"}
        title={project ? "Needs you in this project" : "Needs you"}
        className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-field text-ink-2 outline-none transition-colors hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-brand/40"
      >
        <Bell size={17} strokeWidth={ICON_STROKE} aria-hidden="true" />
        {total > 0 && <span aria-hidden="true" className="absolute right-1 top-1 h-2 w-2 rounded-full bg-warn ring-2 ring-panel" />}
      </Link>
    </div>
  );
}

/** The search box: opens the command menu, with its chord as the hint. */
export function SearchBox({ chord, onOpen }: { chord: string; onOpen: () => void }) {
  return (
    <div className="flex items-center gap-1">
      <div className="flex h-8 min-w-0 flex-1 items-center rounded-field border border-line bg-panel-2 transition-colors focus-within:border-brand/50 hover:border-line-strong">
        <button
          type="button"
          onClick={onOpen}
          aria-label={`Search projects, tasks and agents (${chord})`}
          className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-l-field px-2.5 text-left text-[12.5px] text-ink-3 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand/40"
        >
          <Search size={14} strokeWidth={ICON_STROKE} aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">Search or jump to</span>
          <kbd className="rounded-[5px] border border-line bg-panel px-1.5 py-px font-mono text-[10px] font-medium tracking-tight text-ink-3">{chord}</kbd>
        </button>
      </div>
    </div>
  );
}
