import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { defaultRepoDocId, repoDocById, repoDocGroups, repoDocs } from "../../lib/repoDocs.ts";

/** The Docs page lists the checkout's own Markdown; each entry points at one file. */
test("every document has an id of its own and names its file", () => {
  const ids = repoDocs.map((doc) => doc.id);
  assert.equal(new Set(ids).size, ids.length, "two documents share an id");
  for (const doc of repoDocs) {
    assert.equal(doc.id, doc.id.toLowerCase());
    assert.equal(doc.id.includes(" "), false, `${doc.id} has a space`);
    assert.ok(doc.file.toUpperCase().endsWith(".MD"), `${doc.file} is not Markdown`);
    assert.ok(doc.title.length > 0 && doc.description.length > 0, `${doc.id} has no title or description`);
  }
});

test("the newest study is in the list and opens first", () => {
  assert.equal(defaultRepoDocId, "gap-openmausbot");
  assert.equal(repoDocById(undefined).id, defaultRepoDocId);
  assert.equal(repoDocById("nothing-here").id, defaultRepoDocId);
  assert.equal(repoDocById("gap-openmausbot").file, "GAP-OPENMAUSBOT.MD");
  assert.equal(repoDocById("gap-threadbear").file, "GAP-THREADBEAR.MD");
  assert.equal(repoDocById("readme").file, "README.md");
});

test("groups keep the order the documents are listed in", () => {
  const groups = repoDocGroups();
  assert.deepEqual(
    groups.map((group) => group.group),
    ["Gap studies", "Overview", "Contributing", "Prompts"],
  );
  assert.deepEqual(
    groups.flatMap((group) => group.docs.map((doc) => doc.id)),
    repoDocs.map((doc) => doc.id),
  );
});

/** The page reads each document from the checkout by name; a missing file is a 404 in the UI. */
test("every document the page lists is a file at the checkout root", () => {
  for (const doc of repoDocs) {
    assert.ok(existsSync(new URL(`../../../../${doc.file}`, import.meta.url)), `${doc.file} is not in this checkout`);
  }
});
