
import { FileCode2, FolderGit2, FolderOpen, Globe, Menu, MoreHorizontal, PanelRightOpen, Pin, Plus, Terminal, Trash2 } from "lucide-react";
import { useState } from "react";
import InitialAvatar from "../InitialAvatar";
import { useToast } from "../Toasts";
import OpenInMenu from "./OpenInMenu";
import ProjectAvatar from "../shell/ProjectAvatar";
import { iconButtonClass, popoverClass, usePopover } from "../shell/usePopover";
import { agentName, roleLabel } from "@/lib/agentRoles";
import { isDesktopShell } from "@/lib/desktopShell";
import { requestOpenIn } from "@/lib/openInRequest";
import { agentStatusView, type StatusMap } from "@/lib/teamStatus";
import type { AgentRef as Agent } from "@/lib/types";
import { resolvePreviewUrl } from "@/lib/previewUrl";

export type ChatTab = "chat" | "files";

type PinnedMessage = { _id: string; content: string; authorType: string; agentId?: string; taskId?: string; _creationTime: number };

type ProjectLike = { _id?: string; name?: string; devUrl?: string; workspacePath?: string } | null | undefined;

/** A button inside the header's action cluster. */
const CLUSTER_BUTTON =
  "flex h-7 w-7 items-center justify-center rounded-[7px] text-ink-2 outline-none transition hover:bg-panel hover:text-ink focus-visible:ring-2 focus-visible:ring-brand/40";

/** A row of a header popover: avatar, what it is, and the word on the right. */
const POPOVER_ROW = "flex w-full items-center gap-2.5 px-3.5 py-1.5 text-left outline-none hover:bg-hover focus-visible:bg-hover";

/** The last folder of a workspace path (literal separators, no pattern). */
function folderName(path: string | undefined): string | null {
  if (!path) return null;
  const parts = path
    .split("/")
    .flatMap((segment) => segment.split("\\"))
    .filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : null;
}

/** Where the thread's project lives: the dev URL's host, else its workspace folder. */
function projectHome(project: ProjectLike): { label: string; web: boolean } | null {
  if (!project) return null;
  if (project.devUrl) {
    try {
      return { label: new URL(project.devUrl).host, web: true };
    } catch {
      /* not a URL — fall through to the folder */
    }
  }
  const folder = folderName(project.workspacePath);
  return folder ? { label: folder, web: false } : null;
}

/** The hairline between two live facts in the identity line. */
function FactRule() {
  return <span aria-hidden="true" className="h-2.5 w-px shrink-0 bg-line-strong" />;
}

/** What one agent is doing right now: the roster's word, its tint and its avatar dot. */
function agentState(agent: Agent, status?: StatusMap) {
  const view = agentStatusView(status?.[agent._id]);
  const tone = view.kind === "waiting" ? "text-warn" : view.kind === "idle" || view.kind === "disabled" ? "text-ink-3" : "text-ink-2";
  return { label: view.label, tone, avatar: view.avatar };
}

/**
 * The thread's header: one row of identity and live team facts, then the pinned
 * note. The identity line reads as the thread's instrument panel — where the
 * project lives, how many agents it has, how many are working and how many are
 * waiting on the user — so the masthead itself says what state the thread is in
 * instead of carrying a decorative subtitle. The team bench opens the roster;
 * the two controls on the right stay quiet in one cluster.
 */
export default function ChatHeader({
  project,
  agents,
  status,
  onTab,
  branch,
  onOpenDiff,
  onOpenBrowser,
  taskThread,
  onOpenTaskThread,
  pins,
  onJumpToPin,
  onOpenAgent,
  onClearThread,
  onOpenDrawer,
  threadTitle,
  formatTime,
}: {
  project: ProjectLike;
  agents: Agent[];
  status?: StatusMap;
  onTab: (tab: ChatTab) => void;
  branch: { name: string; taskId: string } | null;
  onOpenDiff: () => void;
  /** Opens the project's browser beside the chat (BrowserPanel). */
  onOpenBrowser: () => void;
  /** The task this chat started whose thread the menu opens (lib/taskThreadTarget); null = none yet. */
  taskThread: { taskId: string; title: string } | null;
  /** Opens the workspace panel on its "Thread" tab (WorkspacePanel). */
  onOpenTaskThread: () => void;
  pins: PinnedMessage[] | undefined;
  onJumpToPin: (message: PinnedMessage) => void;
  onOpenAgent?: (agentId: string) => void;
  onClearThread: () => void;
  onOpenDrawer: () => void;
  /** The thread's own name, from its first request (lib/threadTitle.ts). */
  threadTitle?: string | null;
  formatTime: (ms: number) => string;
}) {
  const toolsPop = usePopover();
  const rosterPop = usePopover<HTMLSpanElement>();
  const morePop = usePopover();
  const toast = useToast();
  const [openingTerminal, setOpeningTerminal] = useState(false);
  const home = projectHome(project);
  // The masthead names the thread, not the project: the first request names
  // it (lib/threadTitle.ts), so a list of threads reads as its requests. A
  // thread with no request yet keeps the project's name.
  const title = threadTitle?.trim() || project?.name || "Project";
  const browserUrl = resolvePreviewUrl({ devUrl: project?.devUrl }).url;
  const stacked = agents.slice(0, 3);
  const extraAgents = Math.max(0, agents.length - stacked.length);
  const latestPin = pins?.[0];
  const working = agents.filter((agent) => {
    const kind = agentStatusView(status?.[agent._id]).kind;
    return kind === "working" || kind === "thinking" || kind === "testing";
  }).length;
  const waiting = agents.filter((agent) => agentStatusView(status?.[agent._id]).kind === "waiting").length;
  const agentRole = (id?: string) => roleLabel(agents.find((a) => a._id === id)?.role);

  /**
   * Open this project's folder in the terminal app on this computer. Nothing
   * runs here: /api/open-in resolves the folder from the project and starts the
   * terminal there, so the shell in that window is the person's own.
   */
  const openTerminal = async () => {
    const projectId = project?._id;
    if (!projectId || openingTerminal) return;
    setOpeningTerminal(true);
    const error = await requestOpenIn({ projectId, launcher: "terminal" });
    setOpeningTerminal(false);
    if (error) toast("error", "Could not open a terminal", error);
  };

  return (
    <header className="shrink-0 border-b border-line bg-panel pt-[env(safe-area-inset-top)]">
      {/* Same column as the transcript and the composer, so the project name
          lines up with the messages under it on a wide window. */}
      <div className="mx-auto flex h-14 w-full max-w-[1200px] items-center gap-2 px-2 sm:px-6">
        <button
          type="button"
          onClick={onOpenDrawer}
          aria-label="Open projects and team"
          className={`${iconButtonClass} -ml-1 min-[980px]:hidden`}
        >
          <Menu size={18} />
        </button>

        <div className="flex min-w-0 items-center gap-2.5">
          <ProjectAvatar name={project?.name ?? "•"} size={30} />
          <div className="min-w-0">
            <p className="truncate text-[15px] font-semibold leading-[1.2] tracking-[-0.025em] text-ink">
              {title}
            </p>
            {/* The live line: where this project lives, then the team's state. */}
            <div className="mt-[3px] flex min-w-0 items-center gap-1.5 overflow-hidden text-[11.5px] leading-none text-ink-3">
              {home && (
                <>
                  <span className="flex min-w-0 items-center gap-1">
                    {home.web ? (
                      <Globe size={11} aria-hidden="true" className="shrink-0" />
                    ) : (
                      <FolderGit2 size={11} aria-hidden="true" className="shrink-0" />
                    )}
                    <span className="truncate">{home.label}</span>
                  </span>
                  <FactRule />
                </>
              )}
              <span className="shrink-0">
                {agents.length === 0 ? "No teammates yet" : `${agents.length} ${agents.length === 1 ? "agent" : "agents"}`}
              </span>
              {working > 0 && (
                <>
                  <FactRule />
                  <span className="shrink-0 font-medium text-ink-2">{working} working</span>
                </>
              )}
              {waiting > 0 && (
                <>
                  <FactRule />
                  <span className="shrink-0 font-medium text-warn">{waiting} need you</span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-2">
          {stacked.length > 0 && (
            <span ref={rosterPop.ref} className="relative hidden items-center gap-1.5 sm:flex">
              {stacked.map((agent) => {
                const state = agentState(agent, status);
                return (
                  <button
                    key={agent._id}
                    type="button"
                    onClick={() => onOpenAgent?.(agent._id)}
                    title={`${agentName(agent)}, ${state.label}`}
                    aria-label={`${agentName(agent)}, ${state.label}`}
                    className="rounded-full ring-1 ring-line outline-none transition hover:ring-line-strong focus-visible:ring-2 focus-visible:ring-brand/40"
                  >
                    <InitialAvatar
                      agent
                      avatarParams={agent.avatarParams}
                      name={agentName(agent)}
                      size={22}
                      status={state.avatar}
                    />
                  </button>
                );
              })}
              {extraAgents > 0 && (
                <button
                  type="button"
                  onClick={rosterPop.toggle}
                  aria-expanded={rosterPop.open}
                  aria-label={`Show all ${agents.length} agents`}
                  title="Show the whole team"
                  className="ml-0.5 h-6 rounded-md bg-hover px-1.5 text-[11px] font-medium tabular-nums text-ink-2 outline-none transition hover:text-ink focus-visible:ring-2 focus-visible:ring-brand/40"
                >
                  +{extraAgents}
                </button>
              )}
              {rosterPop.open && (
                <div className={`${popoverClass} right-0 top-full w-72`}>
                  <div className="flex items-baseline justify-between gap-2 px-3.5 pb-1.5 pt-2">
                    <p className="text-[12.5px] font-semibold text-ink">Team</p>
                    <p className="text-[11px] tabular-nums text-ink-3">
                      {working} of {agents.length} working
                    </p>
                  </div>
                  <div className="shell-scroll max-h-80 overflow-y-auto">
                    {agents.map((agent) => {
                      const state = agentState(agent, status);
                      return (
                        <button
                          key={agent._id}
                          type="button"
                          onClick={() => {
                            rosterPop.setOpen(false);
                            onOpenAgent?.(agent._id);
                          }}
                          className={POPOVER_ROW}
                        >
                          <InitialAvatar
                            agent
                            avatarParams={agent.avatarParams}
                            name={agentName(agent)}
                            size={24}
                            status={state.avatar}
                          />
                          <span className="flex min-w-0 flex-1 flex-col">
                            <span className="truncate text-[13px] font-medium leading-tight text-ink">
                              {agentName(agent)}
                            </span>
                            <span className="truncate text-[11px] leading-tight text-ink-3">{roleLabel(agent.role)}</span>
                          </span>
                          <span className={`shrink-0 text-[11px] ${state.tone}`}>{state.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </span>
          )}

          {/* One cluster for the two menus, so the header's right edge reads as
              a single set of instruments rather than two floating icons. */}
          <div className="flex items-center gap-0.5 rounded-field bg-panel-2 p-0.5">
            <div className="relative" ref={toolsPop.ref}>
              <button
                type="button"
                onClick={toolsPop.toggle}
                aria-expanded={toolsPop.open}
                aria-label="Open project tools"
                title="Project tools"
                className={CLUSTER_BUTTON}
              >
                <Plus size={16} />
              </button>
              {toolsPop.open && (
                <div role="menu" aria-label="Project tools" className={`${popoverClass} right-0 top-full w-56`}>
                  <p className="px-3.5 pb-1 pt-2 text-[11.5px] font-semibold text-ink-3">Project tools</p>
                  {/* The project's app in the app, not a new tab: the panel has an
                      address bar, and saving the address is what QA and the
                      agents open too (BrowserPanel). */}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      toolsPop.setOpen(false);
                      onOpenBrowser();
                    }}
                    title={browserUrl ? "Browse this project's app here." : "Open the browser, then set this project's preview address."}
                    className={POPOVER_ROW}
                  >
                    <Globe size={15} className="text-ink-3" /> Browser
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      toolsPop.setOpen(false);
                      onOpenDiff();
                    }}
                    title="Open the current diff."
                    className={POPOVER_ROW}
                  >
                    <FileCode2 size={15} className="text-ink-3" /> Diff
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      toolsPop.setOpen(false);
                      onTab("files");
                    }}
                    className={POPOVER_ROW}
                  >
                    <FolderOpen size={15} className="text-ink-3" /> Workspace files
                  </button>
                  {/* The project's folder in the terminal app already installed
                      on this computer. Desktop shell only: a browser tab on the
                      same dev server offers no Terminal row. */}
                  {isDesktopShell() && (
                    <button
                      type="button"
                      role="menuitem"
                      disabled={openingTerminal}
                      onClick={() => {
                        toolsPop.setOpen(false);
                        void openTerminal();
                      }}
                      title="Open this project's folder in the terminal app on this computer."
                      className={`${POPOVER_ROW} disabled:opacity-50`}
                    >
                      <Terminal size={15} className="text-ink-3" /> Terminal
                    </button>
                  )}
                  {/* The chat's task, as a tab beside Files and Diff: its
                      approvals, checks and diff live in that panel. Absent
                      until this chat has started a task. */}
                  {taskThread && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        toolsPop.setOpen(false);
                        onOpenTaskThread();
                      }}
                      title={`Open the task thread of "${taskThread.title}" beside the chat.`}
                      className={POPOVER_ROW}
                    >
                      <PanelRightOpen size={15} className="text-ink-3" /> Task thread
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="relative" ref={morePop.ref}>
              <button
                type="button"
                onClick={morePop.toggle}
                aria-expanded={morePop.open}
                aria-label="More actions"
                title="More"
                className={CLUSTER_BUTTON}
              >
                <MoreHorizontal size={16} />
              </button>
              {morePop.open && (
                <div role="menu" className={`${popoverClass} right-0 top-full w-52`}>
                  <OpenInMenu projectId={project?._id} branch={branch} onDone={() => morePop.setOpen(false)} />
                  <div className="my-1 h-px bg-line" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      morePop.setOpen(false);
                      onClearThread();
                    }}
                    className={`${POPOVER_ROW} text-danger`}
                  >
                    <Trash2 size={15} /> Clear chat
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* The pinned note: the thread's one persistent line, ruled off from the
          identity above it and quiet when there is nothing pinned. */}
      <div className="mx-auto w-full max-w-[1200px] px-2 pb-1.5 sm:px-6">
        <div className="flex h-7 min-w-0 items-center gap-2 border-t border-line/60">
          {pins === undefined ? (
            <div className="flex min-w-0 flex-1 items-center gap-2 text-[12px] text-ink-3" aria-live="polite">
              <Pin size={13} aria-hidden="true" className="shrink-0" />
              <span className="truncate">Loading pinned messages…</span>
            </div>
          ) : latestPin ? (
            <button
              type="button"
              onClick={() => onJumpToPin(latestPin)}
              aria-label={`Jump to latest pinned message: ${latestPin.content}`}
              title={latestPin.content}
              className="flex h-7 min-w-0 flex-1 items-center gap-2 rounded-field text-left outline-none transition hover:bg-hover focus-visible:ring-2 focus-visible:ring-brand/40"
            >
              <Pin size={13} aria-hidden="true" className="shrink-0 text-brand" />
              <span className="min-w-0 flex-1 truncate text-[12px] text-ink">{latestPin.content}</span>
              <span className="hidden shrink-0 items-baseline gap-1.5 text-[11px] text-ink-3 sm:flex">
                <span>{latestPin.authorType === "agent" ? agentRole(latestPin.agentId) : "You"}</span>
                <span className="tabular-nums">{formatTime(latestPin._creationTime)}</span>
              </span>
            </button>
          ) : (
            <div className="flex min-w-0 flex-1 items-center gap-2 text-[12px] text-ink-3">
              <Pin size={13} aria-hidden="true" className="shrink-0" />
              <span className="truncate">Pin a message to keep it above the thread.</span>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
