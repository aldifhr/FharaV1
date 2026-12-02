import { useEffect, useState } from "react";
import { ChevronLeft, RefreshCw } from "lucide-react";
import DiffCard from "@/components/DiffCard";
import { InspectorSurface, InspectorTabs } from "@/components/ui/inspector";
import FilesView from "./FilesView";
import BrowserPanel from "./BrowserPanel";
import TaskThreadPanel from "@/components/TaskThreadPanel";
import { DESKTOP_QUERY, useMediaQuery } from "@/lib/useMediaQuery";
import {
  changeMark,
  changeWord,
  changesSummary,
  diffTypeFor,
  sortChanges,
  type WorkspaceChange,
} from "@/lib/workspaceDiff";
import { type WorkspaceTab } from "@/lib/workspaceTabs";

/** What each tab is called. */
const TAB_LABELS: Record<WorkspaceTab, string> = { files: "Files", diff: "Diff", task: "Thread", browser: "Browser" };

/** The mark's colour: new files are ok, removed and conflicted ones are danger. */
function markClass(status: string): string {
  if (status === "added" || status === "untracked") return "text-ok";
  if (status === "deleted" || status === "conflicted") return "text-danger";
  return "text-ink-3";
}

/**
 * The workspace panel, docked to the right of the chat: "Files" is the
 * project's explorer, "Diff" is its folder against the last commit — the
 * modified line beside the original one — "Thread" is the task thread of the
 * task this chat started, and "Browser" is the project's app in a real page
 * (BrowserPanel). Files and Diff read through the web server's read-only routes,
 * which resolve the project's folder themselves, so nothing here touches a file
 * on disk. The open tabs live in the chat panel, so the header's menu can open
 * the panel on any of them: each tab closes from its own ×, and the last tab
 * left closes the panel.
 */
export default function WorkspacePanel({
  project,
  tabs,
  tab,
  onTab,
  onCloseTab,
  events,
  taskId,
}: {
  project: any;
  /** The tabs that are open, in the order they read. */
  tabs: WorkspaceTab[];
  tab: WorkspaceTab;
  onTab: (tab: WorkspaceTab) => void;
  /** Close one tab; the chat panel closes the whole panel with the last one. */
  onCloseTab: (tab: WorkspaceTab) => void;
  /** The project's task events, newest first: the browser starts on the URL QA reached. */
  events?: readonly { type?: unknown; payload?: unknown }[];
  /** The task whose thread the "Thread" tab shows: the one this chat started. */
  taskId?: string | null;
}) {
  // Below 980px the panel takes the main area as a sheet instead of docking.
  const desktop = useMediaQuery(DESKTOP_QUERY, true);
  const projectId = (project as any)?._id as string | undefined;
  const workspacePath = (project as any)?.workspacePath as string | undefined;
  const [files, setFiles] = useState<WorkspaceChange[] | null>(null);
  const [listError, setListError] = useState("");
  const [listReload, setListReload] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [patch, setPatch] = useState<string | null>(null);
  const [patchNote, setPatchNote] = useState("");
  const [patchError, setPatchError] = useState("");
  const [patchReload, setPatchReload] = useState(0);

  // The changed paths load when the Diff tab opens (each load runs git), and
  // again on Refresh.
  useEffect(() => {
    if (tab !== "diff" || !projectId || !workspacePath) return;
    let cancelled = false;
    setFiles(null);
    setListError("");
    fetch(`/api/project-diff?projectId=${encodeURIComponent(projectId)}`)
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return;
        if (data?.error) setListError(String(data.error));
        setFiles(sortChanges(Array.isArray(data?.files) ? (data.files as WorkspaceChange[]) : []));
      })
      .catch(() => {
        if (cancelled) return;
        setListError("Failed to read this workspace's changes");
        setFiles([]);
      });
    return () => {
      cancelled = true;
    };
  }, [tab, projectId, workspacePath, listReload]);

  // One file's unified diff, from the same route.
  useEffect(() => {
    if (!selected || !projectId) return;
    let cancelled = false;
    setPatch(null);
    setPatchError("");
    setPatchNote("");
    fetch(`/api/project-diff?projectId=${encodeURIComponent(projectId)}&filePath=${encodeURIComponent(selected)}`)
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return;
        if (data?.error) {
          setPatchError(String(data.error));
          return;
        }
        setPatchNote(typeof data?.note === "string" ? data.note : "");
        setPatch(typeof data?.patch === "string" ? data.patch : "");
      })
      .catch(() => {
        if (!cancelled) setPatchError("Failed to load this file's diff");
      });
    return () => {
      cancelled = true;
    };
  }, [selected, projectId, patchReload]);

  const selectedChange = (files ?? []).find((file) => file.path === selected);
  const reloadButton = (label: string, run: () => void) => (
    <button
      type="button"
      onClick={run}
      aria-label={label}
      title="Reload"
      className="shrink-0 rounded-md p-1.5 text-ink-3 outline-none hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-ink/30"
    >
      <RefreshCw size={13} aria-hidden="true" />
    </button>
  );

  return (
    <InspectorSurface variant={desktop ? "docked" : "sheet"} role="region" aria-label="Workspace panel">
      <InspectorTabs
        value={tab}
        options={tabs.map((open) => ({
          value: open,
          label: TAB_LABELS[open],
          onClose: () => onCloseTab(open),
        }))}
        onChange={onTab}
        label="Workspace panel"
      />
      {tab === "browser" ? (
        <BrowserPanel project={project} events={events} />
      ) : tab === "files" ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <FilesView project={project} layout="panel" />
        </div>
      ) : tab === "task" ? (
        taskId ? (
          // The task's own thread in this panel: `bare` keeps its surface off,
          // so the tab above stays the one that resizes and closes it, and its
          // Back arrow closes the tab rather than the whole panel.
          <TaskThreadPanel
            key={taskId}
            taskId={taskId}
            bare
            collapsed={false}
            panelWidth={0}
            panelMaxWidth={0}
            onPanelWidthChange={() => undefined}
            onToggle={() => undefined}
            onClose={() => onCloseTab("task")}
          />
        ) : (
          <p className="px-5 py-6 text-[13px] leading-5 text-ink-3">
            This chat has not started a task yet, so there is no task thread to read.
          </p>
        )
      ) : !workspacePath ? (
        <p className="px-5 py-6 text-[13px] leading-5 text-ink-3">
          This project has no folder set, so there is nothing to compare. Right-click the project in the sidebar → Manage project to add one.
        </p>
      ) : selected ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="flex h-[46px] shrink-0 items-center gap-2 border-b border-line bg-panel px-3">
            <button
              type="button"
              onClick={() => setSelected(null)}
              className="flex h-8 shrink-0 items-center gap-1 rounded-lg px-2 text-xs font-medium text-ink-2 outline-none hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-ink/30"
            >
              <ChevronLeft size={15} aria-hidden="true" /> Changed files
            </button>
            <p className="min-w-0 flex-1 truncate font-mono text-[12px] text-ink" title={selected}>
              {selected}
            </p>
            {reloadButton("Reload this diff", () => setPatchReload((value) => value + 1))}
          </div>
          <div className="shell-scroll min-h-0 flex-1 overflow-y-auto">
            {patchError ? (
              <p role="alert" className="px-4 py-3 text-[12.5px] text-danger">
                {patchError}
              </p>
            ) : patch === null ? (
              <p role="status" className="px-4 py-3 text-xs text-ink-3">
                Loading diff…
              </p>
            ) : patch === "" ? (
              <p className="px-4 py-3 text-xs text-ink-3">{patchNote || "No text change for this file."}</p>
            ) : (
              <>
                <DiffCard
                  filePath={selected}
                  diff={patch}
                  changeType={diffTypeFor(selectedChange?.status ?? "modified")}
                  variant="flush"
                  forceUnified
                />
                {patchNote && <p className="px-4 py-2 text-[12px] text-ink-3">{patchNote}</p>}
              </>
            )}
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="flex h-[46px] shrink-0 items-center gap-2 border-b border-line px-4">
            <p className="min-w-0 flex-1 truncate text-[12.5px] text-ink-2">
              {files === null ? "Reading changes…" : changesSummary(files.length)}
            </p>
            {reloadButton("Reload the changed files", () => setListReload((value) => value + 1))}
          </div>
          <div className="shell-scroll min-h-0 flex-1 overflow-y-auto">
            {listError ? (
              <p role="alert" className="px-4 py-3 text-[12.5px] leading-5 text-danger">
                {listError}
              </p>
            ) : files === null ? (
              <p role="status" className="px-4 py-3 text-xs text-ink-3">
                Reading this workspace's changes…
              </p>
            ) : files.length === 0 ? (
              <p className="px-4 py-3 text-xs leading-5 text-ink-3">
                Every file matches the last commit, so there is nothing to diff.
              </p>
            ) : (
              files.map((file) => (
                <button
                  key={file.path}
                  type="button"
                  onClick={() => setSelected(file.path)}
                  className="flex w-full items-center gap-2 border-b border-line px-4 py-2 text-left outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ink/30"
                >
                  <span className={`w-3.5 shrink-0 text-center font-mono text-[12px] font-semibold ${markClass(file.status)}`}>
                    {changeMark(file.status)}
                  </span>
                  <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-ink" title={file.path}>
                    {file.path}
                  </span>
                  <span className="shrink-0 text-[11px] text-ink-3">{changeWord(file.status)}</span>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </InspectorSurface>
  );
}
