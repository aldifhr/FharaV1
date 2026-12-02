/// <reference types="vite/client" />
import { runtimeTest } from "@fhara/runtime/test";
import { describe, expect, test } from "vitest";
import { api } from "@fhara/runtime/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

const EMPTY_BODY = JSON.stringify({ type: "doc", content: [{ type: "paragraph" }] });
const BODY = JSON.stringify({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: "Ship the docs page" }] }],
});

describe("documents", () => {
  test("creates an untitled document that opens with an empty body", async () => {
    const t = runtimeTest(schema, modules);
    const documentId = await t.mutation(api.documents.create, {});
    const row = await t.query(api.documents.get, { documentId });
    expect(row?.title).toBe("Untitled");
    expect(row?.body).toBe(EMPTY_BODY);
    expect(row?.text).toBe("");
    t.cleanup();
  });

  test("saves the title, the body and its plain text", async () => {
    const t = runtimeTest(schema, modules);
    const documentId = await t.mutation(api.documents.create, { title: "  Kickoff  " });
    const saved = await t.mutation(api.documents.save, {
      documentId,
      title: "Kickoff notes",
      body: BODY,
      text: "Ship the docs page",
    });
    const row = await t.query(api.documents.get, { documentId });
    expect(row?.title).toBe("Kickoff notes");
    expect(row?.body).toBe(BODY);
    expect(row?.text).toBe("Ship the docs page");
    expect(row?.updatedAt).toBe(saved.updatedAt);
    // The title it was created with is trimmed, and a pasted line break never
    // makes it into the row.
    expect(saved.title).toBe("Kickoff notes");
    t.cleanup();
  });

  test("lists the newest document first, one line per preview", async () => {
    const t = runtimeTest(schema, modules);
    const older = await t.mutation(api.documents.create, { title: "Older" });
    const newer = await t.mutation(api.documents.create, { title: "Newer" });
    await t.mutation(api.documents.save, {
      documentId: older,
      title: "Older",
      body: BODY,
      text: "Ship the\ndocs   page\n\n",
    });
    await t.run((ctx) => ctx.db.patch(older, { updatedAt: Date.now() + 60_000 }));
    const rows = await t.query(api.documents.list, {});
    expect(rows.map((row: { _id: string }) => row._id)).toEqual([older, newer]);
    expect(rows[0].preview).toBe("Ship the docs page");
    expect(rows[1].preview).toBe("");
    t.cleanup();
  });

  test("refuses a save to a document that is gone", async () => {
    const t = runtimeTest(schema, modules);
    const documentId = await t.mutation(api.documents.create, { title: "Temporary" });
    await t.mutation(api.documents.remove, { documentId });
    expect(await t.query(api.documents.get, { documentId })).toBeNull();
    await expect(
      t.mutation(api.documents.save, { documentId, title: "Late", body: BODY, text: "Late" })
    ).rejects.toThrow("Document not found");
    await expect(t.mutation(api.documents.remove, { documentId })).rejects.toThrow("Document not found");
    t.cleanup();
  });
});
