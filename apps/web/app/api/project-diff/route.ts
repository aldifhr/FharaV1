import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { NextRequest, NextResponse } from "@/lib/serverCompat";
import { rejectUnsafeRequest } from "@/lib/apiGuard";
import { isDeniedPath, isInside } from "@/lib/projectFilesPolicy";
import { NotFoundError, projectWorkspaceBase } from "@/lib/projectWorkspace";
import { relativeWorkspacePath, statusOfCode } from "@/lib/workspaceDiff";

/**
 * Read-only diff of a registered project's folder against its last commit:
 * the changed paths, and one file's unified diff — the original version
 * beside the modified one. The directory is looked up server-side from the
 * `projectId` (never taken from the request), `.git` internals and
 * secret-shaped paths are refused, and git runs with one argv, no shell, a
 * short timeout and `-C` on that directory.
 */

export const runtime = "nodejs";

const MAX_PATCH = 60_000;
const MAX_UNTRACKED_BYTES = 400_000;

type GitResult = { ok: boolean; stdout: string; stderr: string };

function git(cwd: string, args: string[]): Promise<GitResult> {
  return new Promise((resolve) => {
    execFile(
      "git",
      ["-C", cwd, ...args],
      { timeout: 8_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        resolve({ ok: !error, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
      }
    );
  });
}

/** The first line of git's complaint, in words the panel can show. */
function gitFailure(result: GitResult): string {
  if (result.stderr.includes("not a git repository")) {
    return "This workspace is not a git repository, so it has no committed version to compare.";
  }
  const first = result.stderr.trim().split("\n")[0];
  return first || "git could not read this workspace.";
}

/** A new file has no committed version: its own lines are the additions. */
async function untrackedPatch(base: string, relative: string): Promise<string> {
  const absolute = path.join(base, relative);
  const stat = await fs.stat(absolute).catch(() => null);
  if (!stat || !stat.isFile() || stat.size > MAX_UNTRACKED_BYTES) return "";
  const text = await fs.readFile(absolute, "utf8").catch(() => "");
  if (!text || text.includes("\0")) return "";
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return [`@@ -0,0 +1,${lines.length} @@`, ...lines.map((line) => `+${line}`)].join("\n");
}

/** Every path the working tree changed, oldest commit as the reference. */
async function changedFiles(base: string) {
  const top = await git(base, ["rev-parse", "--show-toplevel"]);
  if (!top.ok) return { files: [], error: gitFailure(top) };
  // git names status paths from the repository root; the panel and
  // /api/project-files name them from the project's folder.
  const root = top.stdout.trim();
  // `-- .` keeps a project that is a folder inside a larger repository to its
  // own paths; `-z` leaves paths unquoted, so `slice(3)` is the whole path.
  const status = await git(base, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames", "--", "."]);
  if (!status.ok) return { files: [], error: gitFailure(status) };
  const files: Array<{ path: string; status: string }> = [];
  for (const entry of status.stdout.split("\0")) {
    if (entry.length < 4) continue;
    const absolute = path.join(root, entry.slice(3));
    // A larger repository can change a path beside this folder: not this project's.
    if (!isInside(base, absolute)) continue;
    const file = path.relative(base, absolute).split(path.sep).join("/");
    if (!file || isDeniedPath(file)) continue;
    files.push({ path: file, status: statusOfCode(entry.slice(0, 2)) });
  }
  return { files };
}

/** One file's unified diff: the committed version against the working tree. */
async function fileDiff(base: string, relative: string) {
  const diff = await git(base, ["diff", "HEAD", "--no-color", "--unified=3", "--", relative]);
  let patch = diff.ok ? diff.stdout : "";
  if (!patch.trim()) {
    const status = await git(base, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames", "--", relative]);
    if (status.stdout.slice(0, 2) === "??") patch = await untrackedPatch(base, relative);
  }
  if (!patch.trim()) {
    return {
      filePath: relative,
      patch: "",
      note: diff.ok ? "No text change for this file." : gitFailure(diff),
    };
  }
  return { filePath: relative, patch: patch.slice(0, MAX_PATCH) };
}

export async function GET(request: NextRequest) {
  const rejected = rejectUnsafeRequest(request);
  if (rejected) return rejected;
  try {
    const projectId = (request.nextUrl.searchParams.get("projectId") ?? "").trim();
    if (!projectId) {
      return NextResponse.json({ error: "projectId is required" }, { status: 400 });
    }
    const base = await projectWorkspaceBase(projectId);
    const requested = request.nextUrl.searchParams.get("filePath");
    if (requested !== null) {
      const relative = relativeWorkspacePath(requested);
      if (!relative) return NextResponse.json({ error: "Invalid file path" }, { status: 400 });
      if (isDeniedPath(relative) || !isInside(base, path.resolve(base, relative))) {
        return NextResponse.json({ error: "This file is not available for preview" }, { status: 403 });
      }
      return NextResponse.json(await fileDiff(base, relative));
    }
    return NextResponse.json(await changedFiles(base));
  } catch (error) {
    if (error instanceof NotFoundError) return NextResponse.json({ error: error.message }, { status: 404 });
    return NextResponse.json({ error: "Unable to read this workspace's diff" }, { status: 400 });
  }
}
