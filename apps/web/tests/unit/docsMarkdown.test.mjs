import { test } from "node:test";
import assert from "node:assert/strict";
import { unlinkUnreachableLinks } from "../../lib/docsMarkdown.ts";

/**
 * The Docs page reads the checkout's own Markdown. A link to a file in the
 * checkout has no page in the app, and the renderer's URL guard would draw the
 * label followed by a "[blocked]" badge; the text keeps the path instead.
 */
test("a link to a repository path keeps its text and loses the target", () => {
  assert.equal(
    unlinkUnreachableLinks("| [`apps/api/functions/AGENTS.md`](apps/api/functions/AGENTS.md) | Schema |"),
    "| `apps/api/functions/AGENTS.md` | Schema |",
  );
  assert.equal(unlinkUnreachableLinks("See [the read me](README.md) first."), "See the read me first.");
  assert.equal(unlinkUnreachableLinks("[a](docs/x.md) and [b](docs/y.md)"), "a and b");
});

test("an absolute link or a fragment stays a link", () => {
  const absolute = "[Fhara](https://github.com/owner/fhara) and [docs](HTTP://example.com/x)";
  assert.equal(unlinkUnreachableLinks(absolute), absolute);
  assert.equal(unlinkUnreachableLinks("[Ringkasan](#ringkasan)"), "[Ringkasan](#ringkasan)");
  assert.equal(unlinkUnreachableLinks("[mail](mailto:dev@example.com)"), "[mail](mailto:dev@example.com)");
});

test("a fenced code block keeps its text as written", () => {
  const markdown = ["```md", "[`x.ts`](x.ts)", "```", "[`x.ts`](x.ts)"].join("\n");
  assert.equal(unlinkUnreachableLinks(markdown), ["```md", "[`x.ts`](x.ts)", "```", "`x.ts`"].join("\n"));
});

test("an image, a broken link and plain text are left alone", () => {
  assert.equal(unlinkUnreachableLinks("![screenshot](shot.png)"), "![screenshot](shot.png)");
  assert.equal(unlinkUnreachableLinks("[half a link](no close"), "[half a link](no close");
  assert.equal(unlinkUnreachableLinks("No links, just `a.md` and | a | b |."), "No links, just `a.md` and | a | b |.");
  assert.equal(unlinkUnreachableLinks(""), "");
});
