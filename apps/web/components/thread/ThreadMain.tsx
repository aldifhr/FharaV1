import { useState } from "react";
import ChatPanel from "@/components/ChatPanel";
import TaskThreadPanel from "@/components/TaskThreadPanel";
import OverviewLedger from "@/components/overview/OverviewLedger";
import { useWorkspace } from "@/app/WorkspaceContext";
import { PANEL_DEFAULT_WIDTH, PANEL_MAX_WIDTH } from "@/lib/useResizablePanel";

/**
 * The thread the navigation column has selected, as the workspace's main area.
 * With no thread open the area is the project's overview. A task thread renders
 * every activity of that task — user and agent messages, delegations, execution
 * updates, tool calls, file changes, checks, approvals, questions and completion
 * — in one timeline (`TaskThreadPanel`). The project's own conversation renders
 * `ChatPanel`. Nothing here plans or runs work: the backend's task thread and the
 * worker own that.
 */
export default function ThreadMain({ projectId }: { projectId: string }) {
  const { selectedThread, selectThread } = useWorkspace();
  const [tab, setTab] = useState<"chat" | "files">("chat");

  // No thread open: the project's home is its overview — what waits on a
  // decision, what is executing and the run log — rather than an empty pane.
  if (!selectedThread) {
    return (
      <main
        className="min-h-0 min-w-0 flex-1 overflow-y-auto bg-dots shell-scroll px-6 py-7 max-[979px]:px-4 max-[979px]:py-6"
        aria-label="Project overview"
      >
        <div className="mx-auto w-full max-w-[1080px]">
          <OverviewLedger projectId={projectId} />
        </div>
      </main>
    );
  }

  if (selectedThread.taskId) {
    return (
      <main className="min-h-0 min-w-0 flex-1 overflow-hidden bg-panel">
        <TaskThreadPanel
          key={selectedThread.taskId}
          taskId={selectedThread.taskId}
          collapsed={false}
          panelWidth={PANEL_DEFAULT_WIDTH}
          panelMaxWidth={PANEL_MAX_WIDTH}
          bare
          onPanelWidthChange={() => {}}
          onToggle={() => {}}
          onClose={() => selectThread(null)}
        />
      </main>
    );
  }

  // A conversation thread names the conversation it is; a thread row can only
  // carry one of the two, so a row with neither falls back to the overview.
  const conversationId = selectedThread.conversationId;
  if (!conversationId) {
    return (
      <main
        className="min-h-0 min-w-0 flex-1 overflow-y-auto bg-dots shell-scroll px-6 py-7 max-[979px]:px-4 max-[979px]:py-6"
        aria-label="Project overview"
      >
        <div className="mx-auto w-full max-w-[1080px]">
          <OverviewLedger projectId={projectId} />
        </div>
      </main>
    );
  }

  return (
    <ChatPanel
      key={conversationId}
      projectId={projectId}
      tab={tab}
      setTab={setTab}
      conversationId={conversationId}
    />
  );
}
