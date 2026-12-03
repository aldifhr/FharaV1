
import { useState, type FormEvent } from "react";
import { useMutation } from "convex/react";
import { api } from "../../../api/functions/_generated/api";
import Modal from "../Modal";
import { useToast } from "../Toasts";

const errorText = (err: unknown) => (err instanceof Error ? err.message : "Please try again.");

type ProjectDoc = {
  name?: string;
  /** The address the project's app is served at: the browser, QA and the agents open it. */
  devUrl?: string;
};

const field = "rounded-lg border border-line bg-panel px-3 py-2 text-ink outline-none focus:border-ink/30 focus:ring-2 focus:ring-ink/10";

/** The project's own settings, opened from the project tile's right-click menu. */
export default function ManageProjectModal({
  projectId,
  project,
  onClose,
}: {
  projectId: string;
  project: ProjectDoc;
  onClose: () => void;
}) {
  const toast = useToast();
  const updateProject = useMutation(api.projects.update);
  const [name, setName] = useState(project.name ?? "");
  const [devUrl, setDevUrl] = useState(project.devUrl ?? "");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) {
      setError("Name is required");
      return;
    }
    setError("");
    setSaving(true);
    try {
      // The permission mode is each chat thread's own (plan 086), so this
      // dialog sets none. Saving retires `approvalMode: "auto"`.
      await updateProject({
        projectId: projectId as never,
        name,
        devUrl: devUrl.trim(),
        approvalMode: "ask",
      });
      toast("success", "Project updated");
      onClose();
    } catch (err) {
      setError(`Couldn't save project settings: ${errorText(err)}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={`Manage project · ${name}`} onClose={onClose} maxWidth="max-w-lg">
      <form onSubmit={save} className="mt-4 grid gap-3 text-[14px]">
        <label className="grid gap-1">
          Project name
          <input value={name} onChange={(e) => setName(e.target.value)} required className={field} />
        </label>
        <label className="grid gap-1">
          Preview URL
          <input
            value={devUrl}
            onChange={(e) => setDevUrl(e.target.value)}
            placeholder="http://localhost:5173"
            spellCheck={false}
            className={field}
          />
          <span className="text-[12.5px] text-ink-3">
            The address the project&apos;s app is served at. The browser, QA and the agents open it; leave it empty to set it
            from the browser instead.
          </span>
        </label>
        {error && <p className="text-[13px] text-danger">{error}</p>}
        <button type="submit" disabled={saving} className="rounded-lg bg-ink px-4 py-2 font-medium text-canvas hover:bg-ink/85 disabled:opacity-50">
          {saving ? "Saving…" : "Save project"}
        </button>
      </form>
    </Modal>
  );
}
