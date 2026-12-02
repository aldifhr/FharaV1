/**
 * Documents (the `/documents` page): notes the user writes by hand.
 *
 * A document is the user's own work, not an agent's: nothing here starts a task,
 * asks for approval or touches a workspace. The body is the editor's document
 * JSON in one string column, and `text` is the same body as plain text, which
 * the list previews — so a row is written once per save, never rebuilt by
 * parsing on every read.
 */
import { mutation, query } from "@fhara/runtime/functions";
import { v } from "@fhara/runtime/values";

/** What one document may hold; a longer title is cut, a longer body is refused. */
const TITLE_MAX = 160;
const BODY_MAX = 400_000;
/** The page lists the newest documents; an older one stays readable by id. */
const LIST_LIMIT = 200;
const PREVIEW_MAX = 160;

/** An empty document, so a new one opens with a caret instead of nothing. */
const EMPTY_BODY = JSON.stringify({ type: "doc", content: [{ type: "paragraph" }] });

/** One line of a title: a pasted newline never splits the row. */
function titleOf(raw: string | undefined): string {
  let line = raw ?? "";
  for (const marker of ["\r", "\n"]) {
    const at = line.indexOf(marker);
    if (at !== -1) line = line.slice(0, at);
  }
  const trimmed = line.trim();
  if (!trimmed) return "Untitled";
  return trimmed.length > TITLE_MAX ? trimmed.slice(0, TITLE_MAX) : trimmed;
}

/** A body as plain text on one line: what the list shows under the title. */
function previewOf(text: string): string {
  const words: string[] = [];
  let word = "";
  let open = false;
  for (const char of text) {
    if (char === " " || char === "\n" || char === "\r" || char === "\t") {
      if (open) {
        words.push(word);
        word = "";
        open = false;
      }
      continue;
    }
    word += char;
    open = true;
  }
  if (open) words.push(word);
  const flat = words.join(" ");
  return flat.length > PREVIEW_MAX ? `${flat.slice(0, PREVIEW_MAX - 1)}…` : flat;
}

function checkBody(body: string, text: string): void {
  if (body.length > BODY_MAX) throw new Error(`A document is limited to ${BODY_MAX} characters`);
  if (text.length > BODY_MAX) throw new Error(`A document is limited to ${BODY_MAX} characters`);
}

/** The newest documents, with the one-line preview the list shows. */
export const list = query({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("documents").withIndex("by_updated").order("desc").take(LIST_LIMIT);
    return rows.map((row) => ({
      _id: row._id,
      title: row.title,
      preview: previewOf(row.text ?? ""),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }));
  },
});

/** One document as it was saved, or null when the id names nothing. */
export const get = query({
  args: { documentId: v.id("documents") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.documentId);
    return row ?? null;
  },
});

/** A new, empty document; the title it is given, or "Untitled". */
export const create = mutation({
  args: { title: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const now = Date.now();
    return await ctx.db.insert("documents", {
      title: titleOf(args.title),
      body: EMPTY_BODY,
      text: "",
      createdAt: now,
      updatedAt: now,
    });
  },
});

/** Writes the whole document back, so a save never half-applies. */
export const save = mutation({
  args: {
    documentId: v.id("documents"),
    title: v.string(),
    body: v.string(),
    text: v.string(),
  },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.documentId);
    if (!row) throw new Error("Document not found");
    checkBody(args.body, args.text);
    const title = titleOf(args.title);
    const updatedAt = Date.now();
    await ctx.db.patch(args.documentId, { title, body: args.body, text: args.text, updatedAt });
    return { title, updatedAt };
  },
});

export const remove = mutation({
  args: { documentId: v.id("documents") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.documentId);
    if (!row) throw new Error("Document not found");
    await ctx.db.delete(args.documentId);
    return { removed: true };
  },
});
