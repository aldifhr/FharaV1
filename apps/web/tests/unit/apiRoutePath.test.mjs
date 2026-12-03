import { test } from "node:test";
import assert from "node:assert/strict";
import { apiRouteName } from "../../lib/apiRoutePath.ts";

test("apiRouteName reads the first segment after /api/", () => {
  assert.equal(apiRouteName("/api/project-files?projectId=p1"), "project-files");
  assert.equal(apiRouteName("/api/about"), "about");
  assert.equal(apiRouteName("/api/repo-docs?id=a#top"), "repo-docs");
});

test("apiRouteName rejects non-API and empty paths", () => {
  assert.equal(apiRouteName("/api"), null);
  assert.equal(apiRouteName("/api/"), null);
  assert.equal(apiRouteName("/apix/about"), null);
  assert.equal(apiRouteName("/projects/1"), null);
});
