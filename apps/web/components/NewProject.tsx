
import { FormEvent, useEffect, useState } from "react";
import { createContext, useCallback, useContext } from "react";
import { useMutation } from "@fhara/runtime/react";
import { useRouter } from "@/lib/spaRouter";
import { api } from "@fhara/runtime/api";
import Modal from "./Modal";
import GitInitNote, { useRepoReadinessNote } from "./GitInitNote";
import { suggestProjectPath, useUiPref } from "@/lib/uiPrefs";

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

  if (!open) return null;

  return (
    <Modal title="Add project" onClose={onClose}>
      <form onSubmit={handleSubmit} className="mt-4 grid gap-3">
        <>
            <label className="grid gap-1 text-sm">
              Project name
              <input
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                  if (!pathEdited && projectsFolder) setWorkspacePath(suggestProjectPath(projectsFolder, event.target.value));
                }}
                placeholder="E.g. Fhara"
                required
                autoFocus
                className="rounded-field border border-line bg-panel px-3 py-2 text-[13px] text-ink outline-none focus-visible:border-line-strong"
              />
            </label>
            <label className="grid gap-1 text-sm">
              Folder path
              <div className="flex gap-2">
                <input
                  value={workspacePath}
                  onChange={(event) => {
                    setWorkspacePath(event.target.value);
                    setPathEdited(true);
                  }}
                  placeholder={projectsFolder ? suggestProjectPath(projectsFolder, "my-project") : "C:\\projects\\Fhara"}
                  required
                  className="min-w-0 flex-1 rounded-field border border-line bg-panel px-3 py-2 text-[13px] text-ink outline-none focus-visible:border-line-strong"
                />
                {desktopReady && (
                  <button
                    type="button"
                    onClick={handleSelectFolder}
                    disabled={selectingFolder}
                    className="rounded-field border border-line px-3 py-2 text-[13px] text-ink-2 transition hover:bg-hover hover:text-ink disabled:opacity-50"
                  >
                    {selectingFolder ? "..." : "Select"}
                  </button>
                )}
              </div>
            </label>
            {repoNote.message && (
              <GitInitNote message={repoNote.message} target={{ workspacePath }} compact onDone={repoNote.refresh} />
            )}
            <p className="text-[12.5px] text-ink-3">All fixed team roles are added automatically. You can still add custom agents later.</p>
          </>
        {error && <p role="alert" className="text-[12.5px] text-danger">{error}</p>}
        <button
          type="submit"
          disabled={saving}
          className="mt-1 rounded-field bg-brand px-4 py-2 text-[13px] font-medium text-brand-ink transition-colors hover:bg-brand-hover disabled:opacity-50"
        >
          {saving ? "Saving..." : "Create project"}
        </button>
      </form>
    </Modal>
  );
}
