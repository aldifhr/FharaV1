import { useEffect } from "react";
import { FileCode2 } from "lucide-react";
import FilesView from "./chat/FilesView";
import { InspectorHeader, InspectorSurface } from "./ui/inspector";

export default function ProjectFilesPanel({
  project,
  panelWidth,
  panelMaxWidth,
  fullScreen,
  onPanelWidthChange,
  onClose,
}: {
  project: { _id: string; name?: string; workspacePath?: string };
  panelWidth: number;
  panelMaxWidth: number;
  fullScreen: boolean;
  onPanelWidthChange: (width: number) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!fullScreen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [fullScreen, onClose]);

  return (
    <InspectorSurface
      variant={fullScreen ? "sheet" : "docked"}
      width={panelWidth}
      maxWidth={panelMaxWidth}
      onWidthChange={onPanelWidthChange}
      resizeLabel="Resize project files"
    >
      <InspectorHeader
        title="Project files"
        subtitle={project.name ?? "Workspace"}
        icon={
          <span className="flex size-8 items-center justify-center rounded-lg bg-brand-soft text-brand">
            <FileCode2 size={16} aria-hidden="true" />
          </span>
        }
        onClose={onClose}
        closeLabel="Close project files"
      />
      <div className="min-h-0 flex-1 p-3">
        <FilesView project={project} layout="panel" />
      </div>
    </InspectorSurface>
  );
}
