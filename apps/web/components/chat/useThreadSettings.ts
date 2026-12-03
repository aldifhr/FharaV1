import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../../api/functions/_generated/api";
import { resolvedPermissionMode, type PermissionMode } from "@/api/functions/lib/permissionModes";

/** The composer's per-thread settings (plan 041/086): one row per chat thread. */
export type ThreadSettings = {
  _id: string;
  /** The thread's own mode; null/absent = it never chose one. */
  permissionMode?: PermissionMode | null;
  preferredModelRowId?: string | null;
  workspaceStrategy?: "local" | "worktree" | null;
};

type ThreadRow = ThreadSettings & { title?: string | null; status?: "active" | "closed" };

/**
 * The thread's own row: its title and status for the header, and the composer's
 * mode, model and workspace choice, which belong to the thread so they survive
 * reloads and thread switches. Unset keeps plan 020/055 behaviour.
 */
export function useThreadSettings({
  projectId,
  conversationId,
  project,
}: {
  projectId: string;
  conversationId: string;
  project: { defaultPermissionMode?: unknown } | undefined;
}) {
  const openThread = useQuery(api.conversations.get, {
    conversationId: conversationId as never,
  }) as ThreadRow | undefined;
  const setChatSettings = useMutation(api.conversations.setChatSettings);
  const [permissionModeChoice, setPermissionModeChoice] = useState<PermissionMode | null>(null);
  const [modelChoice, setModelChoice] = useState<string | null>(null);
  const [workspaceChoice, setWorkspaceChoice] = useState<"local" | "worktree" | null>(null);
  const [settingsLoadedFor, setSettingsLoadedFor] = useState<string | null>(null);
  useEffect(() => {
    setPermissionModeChoice(null);
    setModelChoice(null);
    setWorkspaceChoice(null);
    setSettingsLoadedFor(null);
  }, [projectId]);
  useEffect(() => {
    const id = openThread?._id;
    if (!id || settingsLoadedFor === id) return;
    setSettingsLoadedFor(id);
    setPermissionModeChoice(openThread?.permissionMode ?? null);
    setModelChoice(openThread?.preferredModelRowId ?? null);
    setWorkspaceChoice(openThread?.workspaceStrategy ?? null);
  }, [openThread, settingsLoadedFor]);
  const persistSettings = (next: {
    permissionMode?: PermissionMode;
    preferredModelRowId?: string | null;
    workspaceStrategy?: "local" | "worktree";
  }) => {
    const id = conversationId;
    if (!id) return;
    void setChatSettings({
      conversationId: id as never,
      ...(next.permissionMode !== undefined ? { permissionMode: next.permissionMode } : {}),
      ...(next.preferredModelRowId !== undefined ? { preferredModelRowId: (next.preferredModelRowId ?? null) as never } : {}),
      ...(next.workspaceStrategy !== undefined ? { workspaceStrategy: next.workspaceStrategy } : {}),
    }).catch(() => undefined);
  };
  const choosePermissionMode = (mode: PermissionMode) => {
    setPermissionModeChoice(mode);
    persistSettings({ permissionMode: mode });
  };
  const chooseModel = (id: string | null) => {
    setModelChoice(id);
    persistSettings({ preferredModelRowId: id });
  };
  const chooseWorkspace = (strategy: "local" | "worktree") => {
    setWorkspaceChoice(strategy);
    persistSettings({ workspaceStrategy: strategy });
  };
  const permissionMode: PermissionMode =
    permissionModeChoice ?? resolvedPermissionMode({ conversation: openThread, project });
  return {
    threadTitle: openThread?.title ?? null,
    conversationClosed: openThread?.status === "closed",
    permissionMode,
    modelChoice,
    workspaceChoice,
    choosePermissionMode,
    chooseModel,
    chooseWorkspace,
  };
}
