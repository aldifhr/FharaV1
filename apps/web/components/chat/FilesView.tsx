
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ChevronLeft,
  ChevronsUpDown,
  FileCode2,
  FileImage,
  FileText,
  FolderX,
  Search,
  Terminal,
} from "lucide-react";

import { useToast } from "../Toasts";
import { isDesktopShell } from "@/lib/desktopShell";
import { requestOpenIn } from "@/lib/openInRequest";
import {
  CollapseButton,
  File,
  Folder,
  Tree,
  type TreeViewElement,
} from "@/components/ui/file-tree";

function buildTree(paths: string[]): TreeViewElement[] {
  const roots: TreeViewElement[] = [];
  const byPath = new Map<string, TreeViewElement>();

  for (const filePath of paths) {
    const parts = filePath.split("/").filter(Boolean);
    let siblings = roots;
    let accumulated = "";

    parts.forEach((part, index) => {
      accumulated = accumulated ? `${accumulated}/${part}` : part;
      const isFile = index === parts.length - 1;
      let node = byPath.get(accumulated);
      if (!node) {
        node = isFile
          ? { id: accumulated, name: part, type: "file" }
          : { id: accumulated, name: part, type: "folder", children: [] };
        byPath.set(accumulated, node);
        siblings.push(node);
      }
      if (!isFile && node.children) siblings = node.children;
    });
  }
  return roots;
}

function fileIconFor(name: string) {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  if (["png", "jpg", "jpeg", "gif", "webp", "svg", "ico", "avif", "bmp"].includes(ext)) {
    return <FileImage className="size-4 shrink-0 text-ink-3" />;
  }
  if (
    ["ts", "tsx", "js", "jsx", "mjs", "cjs", "py", "go", "rs", "java", "c", "cpp", "css", "html", "json", "yml", "yaml", "sh"].includes(ext)
  ) {
    return <FileCode2 className="size-4 shrink-0 text-ink-3" />;
  }
  return <FileText className="size-4 shrink-0 text-ink-3" />;
}

export default function FilesView({ project, layout = "workspace" }: { project: any; layout?: "workspace" | "panel" }) {
  const compact = layout === "panel";
  const workspacePath = (project as any)?.workspacePath as string | undefined;
  const projectId = (project as any)?._id as string | undefined;
  const toast = useToast();
  const [openingTerminal, setOpeningTerminal] = useState(false);
  const [files, setFiles] = useState<string[] | null>(null);
  const [totalFiles, setTotalFiles] = useState(0);
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [content, setContent] = useState<string | null>(null);
  const [imageSrc, setImageSrc] = useState<string | null>(null);
  const [binaryNote, setBinaryNote] = useState<string | null>(null);
  // Ignore responses from earlier clicks (a slow file must not overwrite a newer one).
  const fileReqId = useRef(0);

  useEffect(() => {
    setImageSrc(null);
    setBinaryNote(null);
  }, [selected]);

  useEffect(() => {
    if (!workspacePath || !projectId) {
      setFiles(null);
      setSelected(null);
      return;
    }
    let cancelled = false;
    setFiles(null);
    setError("");
    setSelected(null);
    setContent(null);
    setImageSrc(null);
    setBinaryNote(null);
    fetch(`/api/project-files?projectId=${encodeURIComponent(projectId)}`)
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return;
        if ((data as any)?.error) setError((data as any).error);
        else {
          const meta = data as { files?: string[]; totalFiles?: number; truncated?: boolean };
          setFiles(meta.files ?? []);
          setTotalFiles(meta.totalFiles ?? 0);
          setTruncated(!!meta.truncated);
        }
      })
      .catch(() => {
        if (!cancelled) setError("Failed to load workspace files");
      });
    return () => {
      cancelled = true;
    };
  }, [workspacePath, projectId]);

  const openFile = (filePath: string) => {
    if (!workspacePath || !projectId) return;
    const reqId = ++fileReqId.current;
    setSelected(filePath);
    setContent(null);
    setImageSrc(null);
    setBinaryNote(null);
    fetch(
      `/api/project-files?projectId=${encodeURIComponent(projectId)}&filePath=${encodeURIComponent(filePath)}`
    )
      .then((res) => res.json())
      .then((data) => {
        if (reqId !== fileReqId.current) return;
        if ((data as any)?.image && (data as any)?.data && (data as any)?.mime) {
          setImageSrc(`data:${(data as any).mime};base64,${(data as any).data}`);
          setContent("");
        } else if ((data as any)?.binary) {
          setContent("");
          setBinaryNote((data as any)?.reason ?? "Binary file — preview not available");
        } else {
          setContent((data as any)?.content ?? "");
        }
      })
      .catch(() => {
        if (reqId === fileReqId.current) setContent("Failed to load file");
      });
  };

  const visible = useMemo(
    () => (files ?? []).filter((file) => !query || file.toLowerCase().includes(query.toLowerCase())),
    [files, query]
  );
  const tree = useMemo(() => buildTree(visible), [visible]);
  const initialExpanded = useMemo(
    () => tree.filter((node) => node.type === "folder").map((node) => node.id),
    [tree]
  );

  const renderNodes = (nodes: TreeViewElement[]): ReactNode =>
    nodes.map((node) =>
      node.type === "folder" ? (
        <Folder
          key={node.id}
          value={node.id}
          element={node.name}
          className="w-full text-[13px] text-ink"
        >
          {renderNodes(node.children ?? [])}
        </Folder>
      ) : (
        <File
          key={node.id}
          value={node.id}
          handleSelect={openFile}
          fileIcon={fileIconFor(node.name)}
          className="w-full max-w-full text-[13px] text-ink"
        >
          <span className="min-w-0 truncate">{node.name}</span>
        </File>
      )
    );

  /**
   * Open this folder in the terminal app on this computer. Nothing runs here:
   * /api/open-in resolves the folder from the project and starts the terminal
   * there, so the shell in that window is the person's own.
   */
  const openTerminal = async () => {
    if (!projectId || openingTerminal) return;
    setOpeningTerminal(true);
    const error = await requestOpenIn({ projectId, launcher: "terminal" });
    setOpeningTerminal(false);
    if (error) toast("error", "Could not open a terminal", error);
  };

  if (project && !workspacePath) {
    return (
      <div className={`flex flex-col items-center justify-center gap-3 rounded-2xl border border-line bg-panel px-6 py-12 text-center shadow-card ${compact ? "h-full min-h-0" : "min-h-[360px]"}`}>
        <span className="flex size-11 items-center justify-center rounded-xl bg-panel-2 text-ink-3">
          <FolderX size={20} aria-hidden="true" />
        </span>
        <div>
          <p className="text-sm font-semibold text-ink">This project has no folder set</p>
          <p className="mt-1 max-w-xs text-[13px] leading-5 text-ink-3">Right-click the project in the sidebar → Manage project to add a folder path and browse its files here.</p>
        </div>
      </div>
    );
  }

  const explorerClass = compact
    ? `flex h-full w-full shrink-0 flex-col bg-panel ${selected ? "hidden" : ""}`
    : `flex w-full shrink-0 flex-col bg-panel md:w-[280px] md:border-r md:border-line ${selected ? "max-md:hidden" : ""}`;
  const previewClass = compact
    ? `flex min-h-0 min-w-0 flex-1 flex-col bg-canvas ${selected ? "" : "hidden"}`
    : `flex min-h-0 min-w-0 flex-1 flex-col bg-canvas ${selected ? "" : "max-md:hidden"}`;

  return (
    <div className={`flex min-w-0 flex-col overflow-hidden ${compact ? "h-full min-h-0" : "h-[calc(100dvh-16rem)] min-h-[360px] rounded-2xl border border-line bg-panel shadow-card md:flex-row"}`}>
      <aside className={explorerClass}>
        <div className="flex h-[58px] shrink-0 items-center gap-3 px-4">
          <span className="flex size-8 items-center justify-center rounded-lg bg-brand-soft text-brand">
            <FileCode2 size={16} aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-semibold text-ink">Explorer</p>
            <p className="truncate text-[11px] text-ink-3">
              {files ? `${files.length} of ${totalFiles} files${truncated ? " · listing truncated" : ""}` : "Loading workspace…"}
            </p>
          </div>
          {isDesktopShell() && (
            <button
              type="button"
              onClick={() => void openTerminal()}
              disabled={openingTerminal}
              aria-label="Open this folder in Terminal"
              title="Open this folder in the terminal app on this computer."
              className="shrink-0 rounded-md p-1.5 text-ink-3 outline-none hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-ink/30 disabled:opacity-50"
            >
              <Terminal size={15} aria-hidden="true" />
            </button>
          )}
        </div>
        <div className="shrink-0 px-3 pb-3">
          <label className="relative block">
            <Search size={14} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search files…"
              aria-label="Search files"
              className="h-9 w-full rounded-lg border border-line bg-canvas pl-9 pr-3 text-[13px] text-ink outline-none transition placeholder:text-ink-3 focus:border-line-strong focus:bg-panel focus-visible:ring-2 focus-visible:ring-brand/15"
            />
          </label>
        </div>
        <div className="min-h-0 flex-1 overflow-hidden border-t border-line">
          {error ? (
            <p className="px-4 py-3 text-[12px] text-danger">{error}</p>
          ) : !files ? (
            <p role="status" className="px-4 py-3 text-xs text-ink-3">Loading files…</p>
          ) : visible.length === 0 ? (
            <p className="px-4 py-3 text-xs text-ink-3">
              {query ? "No files match your search." : "No files found."}
            </p>
          ) : (
            <Tree
              key={query || "all"}
              initialExpandedItems={initialExpanded}
              className="h-full pt-10 pb-2"
              indicator
            >
              <CollapseButton elements={tree} aria-label="Expand or collapse folders" className="bottom-auto top-1">
                <ChevronsUpDown className="size-3.5 text-ink-3" />
              </CollapseButton>
              {renderNodes(tree)}
            </Tree>
          )}
        </div>
      </aside>
      <section className={previewClass} aria-label="File preview">
        {selected ? (
          <>
            <div className="flex h-[50px] shrink-0 items-center gap-2 border-b border-line bg-panel px-3 sm:px-4">
              <button
                type="button"
                onClick={() => setSelected(null)}
                className={`flex h-8 shrink-0 items-center gap-1 rounded-lg px-2 text-xs font-medium text-ink-2 outline-none hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-ink/30 ${compact ? "" : "md:hidden"}`}
              >
                <ChevronLeft size={15} aria-hidden="true" /> Files
              </button>
              <FileCode2 size={15} aria-hidden="true" className="hidden shrink-0 text-brand sm:block" />
              <p className="min-w-0 flex-1 truncate font-mono text-[12px] text-ink">{selected}</p>
              <span className="hidden shrink-0 rounded-md border border-line bg-canvas px-2 py-1 text-[10px] font-medium uppercase tracking-wide text-ink-3 sm:inline-flex">
                Read only
              </span>
            </div>
            {imageSrc ? (
              <img src={imageSrc} alt={selected} className="min-h-0 w-full flex-1 object-contain bg-panel-2 p-4" />
            ) : content === "" && binaryNote ? (
              <p className="flex min-h-0 flex-1 items-center justify-center px-6 text-sm text-ink-3">{binaryNote}</p>
            ) : (
              <pre className="shell-scroll min-h-0 flex-1 overflow-auto bg-panel px-5 py-4 font-mono text-[12px] leading-6 text-ink">
                {content ?? "Loading…"}
              </pre>
            )}
          </>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
            <span className="flex size-11 items-center justify-center rounded-xl border border-line bg-panel text-ink-3">
              <FileText size={19} aria-hidden="true" />
            </span>
            <div>
              <p className="text-[13px] font-medium text-ink-2">No file open</p>
              <p className="mt-1 text-xs text-ink-3">Choose a file from the explorer to preview it.</p>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
