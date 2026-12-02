import { describe, expect, it } from "vitest";
import { routesForChange } from "../src/http/webApi";

/**
 * The dev backend bundles the web API routes from apps/web once. A watcher
 * reloads what an edit touched, so which route a changed file belongs to is a
 * pure rule worth testing without a filesystem or a running server.
 */
const API_DIR = "/repo/apps/web/app/api";
const LIB_DIR = "/repo/apps/web/lib";
const NAMES = ["about", "repo-docs"];

describe("routesForChange", () => {
  it("reloads the one route whose own file changed", () => {
    expect(routesForChange([`${API_DIR}/repo-docs/route.ts`], NAMES, API_DIR, LIB_DIR)).toEqual(["repo-docs"]);
  });

  it("reloads every route when a module under apps/web/lib changed", () => {
    expect(routesForChange([`${LIB_DIR}/repoDocs.ts`], NAMES, API_DIR, LIB_DIR)).toEqual(["about", "repo-docs"]);
  });

  it("reloads nothing for an unrelated change or a helper inside a route folder", () => {
    expect(routesForChange(["/repo/packages/worker/src/index.ts"], NAMES, API_DIR, LIB_DIR)).toEqual([]);
    expect(routesForChange([`${API_DIR}/about/helper.ts`], NAMES, API_DIR, LIB_DIR)).toEqual([]);
  });

  it("does not treat a folder that merely starts with the lib path as shared", () => {
    expect(routesForChange(["/repo/apps/web/lib-other/thing.ts"], NAMES, API_DIR, LIB_DIR)).toEqual([]);
  });
});
