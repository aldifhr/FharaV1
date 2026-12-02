/**
 * The `documents` table: notes the user writes by hand, beside what the agents
 * write in their threads. Kept out of schema.ts, which is at its line budget.
 *
 * A body is the editor's own document JSON in one string column, so a document
 * reopens exactly as it was written; `text` is that same body as plain text,
 * which is what the list previews without parsing anything. Nothing reads a
 * document but `/documents`, and nothing there approves, pushes or runs, so no
 * approval row sits behind a save.
 */
import { defineTable } from "@fhara/runtime/server";
import { v } from "@fhara/runtime/values";

export const documentFields = {
  title: v.string(),
  body: v.string(),
  text: v.string(),
  createdAt: v.number(),
  updatedAt: v.number(),
};

export const documentTables = {
  // Newest first is the only order the page reads, so its list never scans.
  documents: defineTable(documentFields).index("by_updated", ["updatedAt"]),
};
