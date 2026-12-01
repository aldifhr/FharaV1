
import { useState, type FormEvent } from "react";
import { useMutation } from "@fhara/runtime/react";
import { api } from "@fhara/runtime/api";
import Modal from "../Modal";
import { useToast } from "../Toasts";
import {
  PERMISSION_MODES,
  PERMISSION_MODE_HINTS,
  PERMISSION_MODE_LABELS,
  projectDefaultPermissionMode,
  type PermissionMode,
} from "@/api/functions/lib/permissionModes";

const errorText = (err: unknown) => (err instanceof Error ? err.message : "Please try again.");

type ProjectDoc = {
  name?: string;
  defaultPermissionMode?: PermissionMode;
};

const field = "rounded-lg border border-line bg-panel px-3 py-2 text-ink outline-none focus:border-ink/30 focus:ring-2 focus:ring-ink/10";

/** The few project settings that still belong in the chat header's menu. */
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
  const [permissionMode, setPermissionMode] = useState<PermissionMode>(projectDefaultPermissionMode(project));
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
      // The per-task permission mode replaced the legacy project switch.
      // Saving retires `approvalMode: "auto"` so the default mode governs.
      await updateProject({
        projectId: projectId as never,
        name,
        approvalMode: "ask",
        defaultPermissionMode: permissionMode,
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
          Default permission mode
          <select value={permissionMode} onChange={(e) => setPermissionMode(e.target.value as PermissionMode)} className={field}>
            {PERMISSION_MODES.map((mode) => (
              <option key={mode} value={mode}>
                {PERMISSION_MODE_LABELS[mode]}
              </option>
            ))}
          </select>
          <span className="text-[12.5px] text-ink-3">
            {PERMISSION_MODE_HINTS[permissionMode]}. New tasks start in this mode; change it per task in the composer.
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
