
import { type FormEvent, useEffect, useState } from "react";
import { createContext, useCallback, useContext } from "react";
import { useMutation } from "convex/react";
import { useRouter } from "@/lib/spaRouter";
import { api } from "../../api/functions/_generated/api";
import { AlertCircle, FolderOpen } from "lucide-react";
import Modal from "./Modal";
import InitialAvatar from "./InitialAvatar";
import GitInitNote, { useRepoReadinessNote } from "./GitInitNote";
import { suggestProjectPath, useUiPref } from "@/lib/uiPrefs";
import { AGENT_ROLES, roleLabel } from "@/lib/agentRoles";
import ProjectAvatar from "@/components/shell/ProjectAvatar";

interface NewProjectContextValue {
  open: boolean;
  setOpen: (open: boolean) => void;
  openNewProject: () => void;
}

const NewProjectContext = createContext<NewProjectContextValue | null>(null);

export function useNewProject(): NewProjectContextValue {
  const context = useContext(NewProjectContext);
  if (!context) throw new Error("useNewProject must be used within NewProjectProvider");
  return context;
}

export function NewProjectProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const openNewProject = useCallback(() => setOpen(true), []);

  return (
    <NewProjectContext.Provider value={{ open, setOpen, openNewProject }}>
      {children}
      <NewProjectModal open={open} onClose={() => setOpen(false)} />
    </NewProjectContext.Provider>
  );
}

function NewProjectModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const createProject = useMutation(api.projects.create);
  const [name, setName] = useState("");
  const [workspacePath, setWorkspacePath] = useState("");
  // Lane git-init: a folder that is not a repository (or has no commits) gets the note + Initialize git.
  const repoNote = useRepoReadinessNote(workspacePath.trim() ? { workspacePath } : null);
  // Settings → Workspace: the folder path follows the name under the
  // projects folder until the user edits the path by hand.
  const [projectsFolder] = useUiPref("projectsFolder");
  const [pathEdited, setPathEdited] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [selectingFolder, setSelectingFolder] = useState(false);
  const [desktopReady, setDesktopReady] = useState(false);

  useEffect(() => {
    setDesktopReady(Boolean(window.fharaDesktop));
  }, []);

  useEffect(() => {
    if (!open) {
      setName("");
      setWorkspacePath("");
      setPathEdited(false);
      setError("");
    }
  }, [open]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (!name.trim()) {
      setError("Project name is required");
      return;
    }
    if (!workspacePath.trim()) {
      setError("Folder path is required");
      return;
    }
    setSaving(true);
    try {
      const projectId = (await createProject({ name, workspacePath })) as unknown as string;
      if (!projectId) throw new Error("The project was created but no id came back.");
      // Open the new project: navigate first, then close the modal, and fall
      // back to a full navigation if the client router did not move (e.g.
      // the route was still compiling or the push was dropped).
      const href = `/project/${projectId}`;
      router.push(href);
      window.setTimeout(() => {
        if (window.location.pathname !== href) window.location.assign(href);
      }, 2500);
      setName("");
      setWorkspacePath("");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create project");
    } finally {
      setSaving(false);
    }
  }

  async function handleSelectFolder() {
    if (!window.fharaDesktop) return;
    setSelectingFolder(true);
    setError("");
    try {
      const selectedPath = await window.fharaDesktop.selectFolder();
      if (selectedPath) {
        setWorkspacePath(selectedPath);
        setPathEdited(true);
        if (!name) {
          const folderName = selectedPath.split(/[\\/]/).filter(Boolean).pop();
          if (folderName) setName(folderName);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to select folder");
    } finally {
      setSelectingFolder(false);
    }
  }

  // Drop a hand-edited path and go back to projects folder + project name.
  function applySuggestedPath() {
    if (!projectsFolder) return;
    setWorkspacePath(suggestProjectPath(projectsFolder, name));
    setPathEdited(false);
  }

  if (!open) return null;

  const typedName = name.trim();
  const canSuggestPath = Boolean(projectsFolder && pathEdited && typedName);

  return (
    <Modal title="Add project" onClose={onClose}>
      <form onSubmit={handleSubmit} className="mt-3 flex flex-col gap-3.5">
        <p className="text-[12.5px] leading-relaxed text-ink-3">
          A project is one repository on this Mac, with a team of agents that work in it.
        </p>

        {/* The name and the tile it gets in the sidebar share one row, so the
            field previews the project while you type it. */}
        <div className="flex items-center gap-3 rounded-card border border-line bg-panel-2 px-3 py-2.5 transition-colors focus-within:border-line-strong focus-within:ring-2 focus-within:ring-ink/10">
          <ProjectAvatar name={typedName || "New project"} size={36} />
          <div className="grid min-w-0 flex-1 gap-0.5">
            <label htmlFor="new-project-name" className="text-[11.5px] font-medium text-ink-3">
              Project name
            </label>
            <input
              id="new-project-name"
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                if (!pathEdited && projectsFolder) {
                  setWorkspacePath(suggestProjectPath(projectsFolder, event.target.value));
                }
              }}
              placeholder="E.g. Fhara"
              required
              autoFocus
              className="w-full min-w-0 bg-transparent p-0 text-[15px] font-medium text-ink outline-none placeholder:font-normal placeholder:text-ink-3"
            />
          </div>
        </div>

        <div className="grid gap-1.5">
          <div className="flex items-baseline justify-between gap-3">
            <label htmlFor="new-project-path" className="text-[11.5px] font-medium text-ink-3">
              Folder path
            </label>
            {canSuggestPath && (
              <button
                type="button"
                onClick={applySuggestedPath}
                className="rounded-field px-1 text-[11.5px] text-ink-3 outline-none transition-colors hover:text-ink focus-visible:ring-2 focus-visible:ring-ink/25"
              >
                Use suggested
              </button>
            )}
          </div>
          <div className="flex items-center gap-2 rounded-field border border-line bg-panel pl-2.5 transition-colors focus-within:border-line-strong focus-within:ring-2 focus-within:ring-ink/10">
            <FolderOpen size={14} className="shrink-0 text-ink-3" aria-hidden="true" />
            <input
              id="new-project-path"
              value={workspacePath}
              onChange={(event) => {
                setWorkspacePath(event.target.value);
                setPathEdited(true);
              }}
              placeholder={projectsFolder ? suggestProjectPath(projectsFolder, "my-project") : "C:\\projects\\Fhara"}
              required
              className="min-w-0 flex-1 bg-transparent py-2 text-[13px] text-ink outline-none placeholder:text-ink-3"
            />
            {desktopReady && (
              <button
                type="button"
                onClick={handleSelectFolder}
                disabled={selectingFolder}
                className="my-1 mr-1 shrink-0 rounded-sm bg-panel-2 px-2 py-1 text-[12px] font-medium text-ink-2 transition-colors hover:bg-hover hover:text-ink disabled:opacity-50"
              >
                {selectingFolder ? "Opening…" : "Browse…"}
              </button>
            )}
          </div>
        </div>

        {repoNote.message && (
          <GitInitNote message={repoNote.message} target={{ workspacePath }} compact onDone={repoNote.refresh} />
        )}

        {/* The roster is fixed and complete on day one: the faces say it faster
            than a sentence, and the caption says it in words. */}
        <div className="flex items-center gap-3 rounded-card bg-panel-2 px-3 py-2.5">
          <div className="flex shrink-0" aria-hidden="true">
            {AGENT_ROLES.map((role, index) => (
              <span key={role} className={index === 0 ? "" : "-ml-1.5 rounded-full ring-2 ring-panel-2"}>
                <InitialAvatar name={roleLabel(role)} size={20} />
              </span>
            ))}
          </div>
          <div className="min-w-0">
            <p className="text-[12px] leading-snug text-ink-2">
              All {AGENT_ROLES.length} fixed roles join automatically.
            </p>
            <p className="mt-0.5 text-[11.5px] leading-snug text-ink-3">You can still add custom agents later.</p>
          </div>
        </div>

        {error && (
          <p
            role="alert"
            className="flex items-start gap-2 rounded-field bg-danger/10 px-2.5 py-2 text-[12px] leading-snug text-danger"
          >
            <AlertCircle size={14} className="mt-px shrink-0" aria-hidden="true" />
            <span className="min-w-0">{error}</span>
          </p>
        )}

        <div className="mt-0.5 flex justify-end border-t border-line pt-3">
          <button
            type="submit"
            disabled={saving}
            className="rounded-field bg-brand px-4 py-2 text-[13px] font-medium text-brand-ink shadow-card transition-colors hover:bg-brand-hover disabled:opacity-50"
          >
            {saving ? "Creating…" : "Create project"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
