
import { ChevronRight, Code2, ExternalLink, FolderOpen, Terminal } from "lucide-react";
import { useState } from "react";
import { useToast } from "../Toasts";
import { isDesktopShell } from "@/lib/desktopShell";
import { requestOpenIn } from "@/lib/openInRequest";
import type { LauncherId } from "@/lib/openInPolicy";

/**
 * "Open in…" for the project's more menu: open the project folder, or the
 * current branch's worktree, in VS Code, the file manager or the terminal app.
 * The server route (/api/open-in) runs only for loopback requests and picks
 * the folder itself; this component only names the project, task and launcher.
 * The terminal is offered from the desktop shell alone, never from a browser
 * tab on the same dev server (lib/desktopShell.ts).
 */

const LAUNCHER_ITEMS: { id: LauncherId; label: string; Icon: typeof Code2 }[] = [
  { id: "vscode", label: "VS Code", Icon: Code2 },
  { id: "files", label: "File manager", Icon: FolderOpen },
  { id: "terminal", label: "Terminal", Icon: Terminal },
];

/** The launchers this window may offer: no terminal outside the desktop shell. */
function launcherItems(): typeof LAUNCHER_ITEMS {
  return isDesktopShell() ? LAUNCHER_ITEMS : LAUNCHER_ITEMS.filter((item) => item.id !== "terminal");
}

const itemClass = "flex w-full items-center gap-2.5 px-3 py-2 text-left text-[14px] hover:bg-hover disabled:opacity-50";

export default function OpenInMenu({
  projectId,
  branch,
  onDone,
}: {
  projectId?: string;
  /** The open branch's task, when there is one: its worktree is offered too. */
  branch: { name: string; taskId: string } | null;
  onDone: () => void;
}) {
  const toast = useToast();
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!projectId) return null;

  const open = async (launcher: LauncherId, taskId?: string) => {
    setBusy(true);
    const error = await requestOpenIn({ projectId, launcher, taskId });
    setBusy(false);
    if (error) {
      toast("error", "Could not open the folder", error);
      return;
    }
    onDone();
  };

  const group = (heading: string, taskId?: string) => (
    <div key={heading}>
      <p className="truncate px-3 pb-0.5 pt-1.5 text-[12px] text-ink-3" title={heading}>
        {heading}
      </p>
      {launcherItems().map(({ id, label, Icon }) => (
        <button key={id} type="button" role="menuitem" disabled={busy} onClick={() => void open(id, taskId)} className={`${itemClass} pl-5`}>
          <Icon size={15} className="text-ink-3" /> {label}
        </button>
      ))}
    </div>
  );

  return (
    <>
      <button type="button" role="menuitem" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)} className={itemClass}>
        <ExternalLink size={15} className="text-ink-3" />
        <span className="flex-1">Open in…</span>
        <ChevronRight size={14} className={`text-ink-3 transition-transform ${expanded ? "rotate-90" : ""}`} />
      </button>
      {expanded && (
        <div className="pb-1">
          {group("Project folder")}
          {branch && group(`Worktree · ${branch.name}`, branch.taskId)}
        </div>
      )}
    </>
  );
}
