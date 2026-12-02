import type { LauncherId } from "./openInPolicy";

/**
 * Ask this computer to open a project folder, or a task's worktree, in one of
 * the allowlisted launchers (/api/open-in). The browser names only a project, a
 * task and a launcher id: the server looks the folder up itself and runs the
 * launcher, so no path and no command ever crosses from here.
 *
 * Returns the reason the folder could not be opened, or null when it was.
 */
export async function requestOpenIn(input: {
  projectId: string;
  launcher: LauncherId;
  /** The task whose worktree to open; the project's folder when absent. */
  taskId?: string | null;
}): Promise<string | null> {
  try {
    const response = await fetch("/api/open-in", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId: input.projectId,
        launcher: input.launcher,
        ...(input.taskId ? { taskId: input.taskId } : {}),
      }),
    });
    const result = (await response.json().catch(() => ({}))) as { error?: string };
    if (response.ok) return null;
    return result.error ?? "The folder could not be opened.";
  } catch (error) {
    return error instanceof Error ? error.message : "The folder could not be opened.";
  }
}
