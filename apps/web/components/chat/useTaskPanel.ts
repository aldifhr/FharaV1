import { useEffect, useState } from "react";
import type { WorkspaceTab } from "@/lib/workspaceTabs";

/**
 * The task the workspace panel's Thread tab reads (WorkspacePanel), and the way
 * the chat opens it: a card's Open, a dock row or a tray action picks one task
 * and opens the panel on its Thread tab, so the request and the work it started
 * stay on one screen. The sidebar is what opens a thread as the whole main
 * area. The pick is cleared with the thread it belongs to, so another chat's
 * task never shows here.
 */
export function useTaskPanel({
  projectId,
  conversationId,
  openTab,
}: {
  projectId: string;
  conversationId: string;
  openTab: (tab: WorkspaceTab) => void;
}): { taskId: string | null; openTask: (taskId: string | null) => void } {
  const [taskId, setTaskId] = useState<string | null>(null);
  useEffect(() => setTaskId(null), [projectId, conversationId]);
  const openTask = (next: string | null) => {
    setTaskId(next);
    openTab("task");
  };
  return { taskId, openTask };
}
