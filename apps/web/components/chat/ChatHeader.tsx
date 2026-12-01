
import { FileCode2, FolderOpen, Globe, History, Info, Menu, MoreHorizontal, Pencil, Pin, PinOff, Plus, Trash2 } from "lucide-react";
import { useQuery } from "@fhara/runtime/react";
import { api } from "@fhara/runtime/api";
import InitialAvatar from "../InitialAvatar";
import OpenInMenu from "./OpenInMenu";
import ProjectAvatar from "../shell/ProjectAvatar";
import { iconButtonClass, popoverClass, usePopover } from "../shell/usePopover";
import { agentName, roleLabel } from "@/lib/agentRoles";
import { teamStatusLabel, type StatusMap } from "@/lib/teamStatus";
import { taskRef } from "@/lib/taskDock";
import { formatTokens } from "@/lib/runFormat";
import type { AgentRef as Agent } from "@/lib/types";
import { requestOpenChanges } from "@/lib/changesView";
import { resolvePreviewUrl } from "@/lib/previewUrl";

export type ChatTab = "chat" | "tasks" | "files";

type PinnedMessage = { _id: string; content: string; authorType: string; agentId?: string; taskId?: string; _creationTime: number };

/** "shedi.app" from the dev URL, else the repo folder name. */
function appLabel(project: { devUrl?: string; workspacePath?: string } | null | undefined): string | null {
  if (!project) return null;
  if (project.devUrl) {
    try {
      return new URL(project.devUrl).host;
    } catch {
      /* not a URL — fall through */
    }
  }
  const base = project.workspacePath?.replace(/[\\/]+$/, "").split(/[\\/]/).pop();
  return base || null;
}

export default function ChatHeader({
  project,
  agents,
  status,
  onTab,
  branch,
  onOpenTask,
  pins,
  onJumpToPin,
  onUnpin,
  onOpenAgent,
  onManage,
  onClearChat,
  onOpenDrawer,
  formatTime,
}: {
  project: { _id?: string; name?: string; devUrl?: string; workspacePath?: string } | null | undefined;
  agents: Agent[];
  status?: StatusMap;
  onTab: (tab: ChatTab) => void;
  branch: { name: string; taskId: string } | null;
  onOpenTask: (taskId: string) => void;
  pins: PinnedMessage[] | undefined;
  onJumpToPin: (message: PinnedMessage) => void;
  onUnpin: (messageId: string) => void;
  onOpenAgent?: (agentId: string) => void;
  onManage: () => void;
  onClearChat: () => void;
  onOpenDrawer: () => void;
  formatTime: (ms: number) => string;
}) {
  const infoPop = usePopover();
  const toolsPop = usePopover();
  const rosterPop = usePopover<HTMLSpanElement>();
  const morePop = usePopover();
  const app = appLabel(project);
  const browserUrl = resolvePreviewUrl({ devUrl: project?.devUrl }).url;
  const headerMeta = app && app !== project?.name ? app : `${agents.length} teammates`;
  const stacked = agents.slice(0, 3);
  const extraAgents = Math.max(0, agents.length - stacked.length);
  const pinCount = pins?.length ?? 0;
  const latestPin = pins?.[0];
  const agentRole = (id?: string) => roleLabel(agents.find((a) => a._id === id)?.role);
  // Plan 064: total context (prompt tokens over the project's snapshots) for
  // the header icon; the popover breaks it down per task + chat.
  const contextTotals = useQuery(
    api.contextSnapshots.contextTotals,
    project?._id ? { projectId: project._id as any } : "skip"
  );

  return (
    <header className="shrink-0 border-b border-line bg-panel pt-[env(safe-area-inset-top)]">
      {/* Same column as the transcript and the composer, so the project name
          lines up with the messages under it on a wide window. */}
      <div className="mx-auto flex h-[68px] w-full max-w-[1200px] items-center gap-4 px-4 sm:px-6">
        <button type="button" onClick={onOpenDrawer} aria-label="Open projects and team" className={`${iconButtonClass} -ml-1 min-[980px]:hidden`}>
          <Menu size={18} />
        </button>
        <div className="flex min-w-0 items-center gap-3">
          <ProjectAvatar name={project?.name ?? "•"} size={36} />
          <div className="min-w-0">
            <p className="truncate text-[16px] font-semibold tracking-[-0.02em]">{project?.name ?? "Project"}</p>
            <p className="truncate text-[13px] text-ink-3">{headerMeta}</p>
          </div>
          {stacked.length > 0 && (
            <span className="relative flex shrink-0 items-center max-sm:hidden" ref={rosterPop.ref}>
              {stacked.map((a) => (
                <button
                  key={a._id}
                  type="button"
                  onClick={() => onOpenAgent?.(a._id)}
                  title={`${agentName(a)} · ${teamStatusLabel(status?.[a._id])}`}
                  aria-label={`${agentName(a)}, ${teamStatusLabel(status?.[a._id])}`}
                  className="-ml-1 rounded-full ring-2 ring-panel outline-none first:ml-0 focus-visible:ring-ink/30"
                >
                  <InitialAvatar agent avatarParams={a.avatarParams} name={agentName(a)} size={17} />
                </button>
              ))}
              {extraAgents > 0 && (
                <button
                  type="button"
                  onClick={rosterPop.toggle}
                  aria-expanded={rosterPop.open}
                  aria-label={`Show all ${agents.length} teammates`}
                  title="Show the whole team"
                  className="ml-1.5 h-6 rounded-lg bg-hover px-2 text-[12px] font-medium text-ink-2 outline-none hover:text-ink focus-visible:ring-2 focus-visible:ring-ink/30"
                >
                  +{extraAgents}
                </button>
              )}
              {rosterPop.open && (
                <div className={`${popoverClass} left-0 top-full w-64`}>
                  <p className="px-3.5 pb-1 pt-2 text-[13px] font-semibold">Team · {agents.length}</p>
                  <div className="shell-scroll max-h-72 overflow-y-auto">
                    {agents.map((a) => (
                      <button
                        key={a._id}
                        type="button"
                        onClick={() => { rosterPop.setOpen(false); onOpenAgent?.(a._id); }}
                        className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left hover:bg-hover"
                      >
                        <InitialAvatar agent avatarParams={a.avatarParams} name={agentName(a)} size={20} />
                        <span className="min-w-0 flex-1 truncate text-[13.5px] text-ink">{agentName(a)}</span>
                        <span className="shrink-0 text-[12px] text-ink-3">{teamStatusLabel(status?.[a._id])}</span>
                      </button>
                    ))}
                  </div>
                    </div>
                  )}
                </span>
              )}
        </div>

        <div className="ml-auto flex items-center gap-0.5">
          <div className="relative" ref={toolsPop.ref}>
            <button
              type="button"
              onClick={toolsPop.toggle}
              aria-expanded={toolsPop.open}
              aria-label="Open project tools"
              title="Quick tools"
              className={iconButtonClass}
            >
              <Plus size={17} />
            </button>
            {toolsPop.open && (
              <div role="menu" aria-label="Project tools" className={`${popoverClass} right-0 w-56`}>
                <p className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-ink-3">Project tools</p>
                {browserUrl ? (
                  <a
                    href={browserUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                    role="menuitem"
                    onClick={() => toolsPop.setOpen(false)}
                    className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-[14px] hover:bg-hover"
                  >
                    <Globe size={15} className="text-ink-3" /> Browser preview
                  </a>
                ) : (
                  <button
                    type="button"
                    role="menuitem"
                    disabled
                    title="Set a project dev URL to open a browser preview."
                    className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-[14px] text-ink-3 disabled:opacity-60"
                  >
                    <Globe size={15} /> Browser preview unavailable
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  disabled={!branch}
                  onClick={() => {
                    if (!branch) return;
                    toolsPop.setOpen(false);
                    requestOpenChanges(branch.taskId);
                    onOpenTask(branch.taskId);
                  }}
                  title={branch ? "Open the current task's diff." : "A task branch is needed to view a diff."}
                  className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-[14px] hover:bg-hover disabled:cursor-not-allowed disabled:text-ink-3 disabled:hover:bg-transparent"
                >
                  <FileCode2 size={15} className="text-ink-3" /> Task diff
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    toolsPop.setOpen(false);
                    onTab("files");
                  }}
                  className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-[14px] hover:bg-hover"
                >
                  <FolderOpen size={15} className="text-ink-3" /> Workspace files
                </button>
              </div>
            )}
          </div>
          <div className="relative" ref={infoPop.ref}>
            <button
              type="button"
              onClick={infoPop.toggle}
              aria-expanded={infoPop.open}
              aria-label={`Project details: ${pinCount} pinned message${pinCount === 1 ? "" : "s"}`}
              title="Pinned messages and prompt usage"
              className={iconButtonClass}
            >
              <Info size={16} />
              {pinCount > 0 && <span className="text-[13px] tabular-nums">{pinCount > 99 ? "99+" : pinCount}</span>}
            </button>
            {infoPop.open && (
              <div className={`${popoverClass} right-0 w-[min(25rem,calc(100vw-1.5rem))]`}>
                <div className="px-3.5 pb-2 pt-2">
                  <p className="text-[13px] font-semibold">Pinned</p>
                  <div className="shell-scroll max-h-56 overflow-y-auto">
                    {pinCount === 0 && <p className="pt-1.5 text-[13px] text-ink-3">Nothing pinned yet. Use ⋯ on a message to pin it.</p>}
                    {(pins ?? []).map((m) => (
                      <div key={m._id} className="group flex items-start gap-2 border-t border-line py-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            infoPop.setOpen(false);
                            onJumpToPin(m);
                          }}
                          className="min-w-0 flex-1 text-left"
                        >
                          <p className="text-[12.5px] text-ink-3">
                            <span className="font-medium text-ink-2">{m.authorType === "agent" ? agentRole(m.agentId) : "You"}</span> · {formatTime(m._creationTime)}
                          </p>
                          <p className="mt-0.5 line-clamp-2 break-words text-[13.5px] text-ink">{m.content}</p>
                        </button>
                        <button type="button" aria-label="Unpin message" title="Unpin" onClick={() => onUnpin(m._id)} className="rounded-md p-1.5 text-ink-3 hover:bg-hover hover:text-ink">
                          <PinOff size={13} />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="border-t border-line px-3.5 py-2.5">
                  <p className="flex items-center gap-2 text-[13px] font-semibold">
                    <History size={14} aria-hidden="true" /> Prompt tokens sent (total)
                  </p>
                  <p className="pt-1 text-[12px] text-ink-3">Cumulative across recorded LLM calls, not the live context window.</p>
                  <div className="shell-scroll mt-1 max-h-40 overflow-y-auto">
                    {!contextTotals && <p className="py-1.5 text-[13px] text-ink-3">Loading…</p>}
                    {contextTotals && contextTotals.calls === 0 && (
                      <p className="py-1.5 text-[13px] text-ink-3">No LLM calls recorded yet, so no context used.</p>
                    )}
                    {contextTotals?.tasks.map((t) => (
                      <button
                        key={String(t.taskId)}
                        type="button"
                        onClick={() => {
                          infoPop.setOpen(false);
                          onOpenTask(String(t.taskId));
                        }}
                        className="flex w-full items-center gap-2 border-t border-line py-2 text-left hover:bg-hover"
                      >
                        <span className="shrink-0 font-mono text-[12.5px] font-medium text-ink">{taskRef(String(t.taskId))}</span>
                        <span className="text-[13px] tabular-nums text-ink">~{formatTokens(t.promptTokens)}</span>
                        <span className="ml-auto text-[12px] text-ink-3">
                          {t.calls} {t.calls === 1 ? "call" : "calls"}
                        </span>
                      </button>
                    ))}
                    {contextTotals && contextTotals.chat.calls > 0 && (
                      <div className="flex items-center gap-2 border-t border-line py-2">
                        <span className="text-[12.5px] text-ink-2">Chat</span>
                        <span className="text-[13px] tabular-nums text-ink">~{formatTokens(contextTotals.chat.promptTokens)}</span>
                        <span className="ml-auto text-[12px] text-ink-3">
                          {contextTotals.chat.calls} {contextTotals.chat.calls === 1 ? "call" : "calls"}
                        </span>
                      </div>
                    )}
                    {contextTotals?.capped && (
                      <p className="border-t border-line py-2 text-[12px] text-ink-3">
                        Totals cover the most recent 2,000 calls only.
                      </p>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="relative" ref={morePop.ref}>
            <button type="button" onClick={morePop.toggle} aria-expanded={morePop.open} aria-label="More actions" title="More" className={iconButtonClass}>
              <MoreHorizontal size={17} />
            </button>
            {morePop.open && (
              <div role="menu" className={`${popoverClass} right-0 w-52`}>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    morePop.setOpen(false);
                    onManage();
                  }}
                  className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-[14px] hover:bg-hover"
                >
                  <Pencil size={15} className="text-ink-3" /> Manage project
                </button>
                <OpenInMenu projectId={project?._id} branch={branch} onDone={() => morePop.setOpen(false)} />
                <div className="my-1 h-px bg-line" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    morePop.setOpen(false);
                    onClearChat();
                  }}
                  className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-[14px] text-danger hover:bg-hover"
                >
                  <Trash2 size={15} /> Clear chat
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
      <div className="mx-auto flex h-11 w-full max-w-[1200px] items-center border-t border-line/70 px-4 sm:px-6">
        {pins === undefined ? (
          <div className="flex min-w-0 items-center gap-2 text-[12px] text-ink-3" aria-live="polite">
            <Pin size={14} aria-hidden="true" className="shrink-0" />
            <span>Loading pinned messages…</span>
          </div>
        ) : latestPin ? (
          <button
            type="button"
            onClick={() => onJumpToPin(latestPin)}
            aria-label={`Jump to latest pinned message: ${latestPin.content}`}
            title={latestPin.content}
            className="group flex min-w-0 flex-1 items-center gap-2 rounded-lg text-left outline-none transition hover:bg-hover focus-visible:ring-2 focus-visible:ring-ink/30"
          >
            <Pin size={14} aria-hidden="true" className="shrink-0 text-brand" />
            <span className="shrink-0 text-[11.5px] font-semibold text-ink-3">Latest pinned</span>
            <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink">{latestPin.content}</span>
            <span className="hidden shrink-0 text-[11px] text-ink-3 sm:block">
              {latestPin.authorType === "agent" ? agentRole(latestPin.agentId) : "You"} · {formatTime(latestPin._creationTime)}
            </span>
          </button>
        ) : (
          <div className="flex min-w-0 items-center gap-2 text-[12px] text-ink-3">
            <Pin size={14} aria-hidden="true" className="shrink-0" />
            <span>No pinned messages yet</span>
          </div>
        )}
      </div>
    </header>
  );
}
