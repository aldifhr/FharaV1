import { promises as fs } from "node:fs";
import { FharaRuntimeHttpClient } from "@fhara/runtime/browser";
import { api } from "@fhara/runtime/api";
import { resolveWorkspaceBase } from "./projectFilesPolicy";
import { publicFharaRuntimeUrl } from "./env.client";

/**
 * The project's registered workspace directory, realpath'd (release audit
 * P0-2). The caller names a `projectId`; the directory is looked up
 * server-side in FharaRuntime, never taken from the request. Shared by the
 * read-only file and diff routes so both resolve a project the same way.
 */

export class NotFoundError extends Error {}

export async function projectWorkspaceBase(projectId: string): Promise<string> {
  const runtimeUrl = publicFharaRuntimeUrl();
  if (!runtimeUrl) throw new Error("FHARA_BACKEND_URL is not configured on the web server.");
  const client = new FharaRuntimeHttpClient(runtimeUrl);
  let project: { workspacePath?: string } | null;
  try {
    project = (await client.query(api.projects.get, { projectId })) as { workspacePath?: string } | null;
  } catch {
    throw new NotFoundError("Project not found");
  }
  if (!project?.workspacePath) throw new NotFoundError("Project has no workspace");
  const base = resolveWorkspaceBase(project.workspacePath);
  try {
    return await fs.realpath(base);
  } catch {
    throw new NotFoundError("Workspace directory not found");
  }
}
