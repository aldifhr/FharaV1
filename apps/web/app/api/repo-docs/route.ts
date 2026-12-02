import { promises as fs } from "node:fs";
import path from "node:path";
import { NextRequest, NextResponse } from "@/lib/serverCompat";
import { rejectUnsafeRequest } from "@/lib/apiGuard";
import { repoDocs } from "@/lib/repoDocs";

/**
 * Docs: the text of one repository document, by `id`. The list in
 * lib/repoDocs.ts is the only thing a caller can name, so no path from the
 * request ever reaches the filesystem and only the checkout's own Markdown at
 * the repository root is read. Read-only, like /api/about.
 */

export const runtime = "nodejs";

// The local backend runs with cwd = packages/runtime, and an npm-style run of
// this app has cwd = apps/web; both land on the repository root.
const repoRoot = path.resolve(process.cwd(), "../..");
/** A document larger than this is cut, so one file cannot flood the page. */
const MAX_TEXT = 400_000;

export async function GET(request: NextRequest) {
  const rejected = rejectUnsafeRequest(request);
  if (rejected) return rejected;
  const id = (request.nextUrl.searchParams.get("id") ?? "").trim();
  const doc = repoDocs.find((entry) => entry.id === id);
  if (!doc) return NextResponse.json({ error: "Unknown document" }, { status: 404 });
  try {
    const text = await fs.readFile(path.join(repoRoot, doc.file), "utf8");
    return NextResponse.json({ id: doc.id, file: doc.file, text: text.slice(0, MAX_TEXT) });
  } catch {
    return NextResponse.json({ error: `${doc.file} is not in this checkout` }, { status: 404 });
  }
}
