// The pre-hydration theme script must keep a saved Sky palette across reload.
// It runs before React, so a wrong whitelist here silently overwrites the
// stored preference with the legacy `theme` key and the page boots dark.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const html = readFileSync(new URL("../../index.html", import.meta.url), "utf8");
const open = html.indexOf("<script>");
const close = html.indexOf("</script>", open);
assert.ok(open >= 0 && close > open, "index.html must hold the theme boot script");
const boot = html.slice(open + "<script>".length, close);

function bootWith({ stored = {}, legacy = {}, osDark = false } = {}) {
  const entries = new Map();
  for (const key of ["fhara-theme", "fhara-font"]) {
    if (key in stored) entries.set(key, stored[key]);
  }
  if ("theme" in legacy) entries.set("theme", legacy.theme);
  const localStorage = {
    get length() {
      return entries.size;
    },
    key: (index) => [...entries.keys()][index] ?? null,
    getItem: (key) => (entries.has(key) ? entries.get(key) : null),
    setItem: (key, value) => entries.set(key, String(value)),
    removeItem: (key) => entries.delete(key),
  };
  const classes = new Set();
  const attrs = {};
  const documentElement = {
    classList: { toggle: (name, force) => (force ? classes.add(name) : classes.delete(name)) },
    setAttribute: (name, value) => {
      attrs[name] = value;
    },
    style: {},
  };
  vm.runInNewContext(boot, {
    localStorage,
    document: { documentElement },
    window: { matchMedia: () => ({ matches: osDark }) },
  });
  return { stored: Object.fromEntries(entries), classes, attrs, style: documentElement.style };
}

test("Sky survives a reload even when a legacy dark key exists", () => {
  const result = bootWith({ stored: { "fhara-theme": "sky" }, legacy: { theme: "dark" }, osDark: true });
  assert.equal(result.stored["fhara-theme"], "sky");
  assert.equal(result.attrs["data-palette"], "sky");
  assert.equal(result.attrs["data-theme"], "light");
  assert.equal(result.style.colorScheme, "light");
  assert.equal(result.classes.has("dark"), false);
});

test("Sky is kept with no legacy key even when the OS prefers dark", () => {
  const result = bootWith({ stored: { "fhara-theme": "sky" }, osDark: true });
  assert.equal(result.stored["fhara-theme"], "sky");
  assert.equal(result.attrs["data-palette"], "sky");
  assert.equal(result.classes.has("dark"), false);
});

test("a retired palette falls back to Paper instead of breaking the boot", () => {
  for (const retired of ["bubblegum-pink", "soft-mint"]) {
    const result = bootWith({ stored: { "fhara-theme": retired }, osDark: false });
    assert.equal(result.attrs["data-palette"], "paper");
    assert.equal(result.attrs["data-theme"], "light");
    assert.equal(result.style.colorScheme, "light");
    assert.equal(result.classes.has("dark"), false);
  }
});

test("Ink survives a reload and stays a dark palette", () => {
  const result = bootWith({ stored: { "fhara-theme": "ink" }, osDark: false });
  assert.equal(result.stored["fhara-theme"], "ink");
  assert.equal(result.attrs["data-palette"], "ink");
  assert.equal(result.attrs["data-theme"], "dark");
  assert.equal(result.style.colorScheme, "dark");
  assert.equal(result.classes.has("dark"), true);
});

test("Flamingo survives a reload and stays a light palette", () => {
  const result = bootWith({ stored: { "fhara-theme": "flamingo" }, osDark: true });
  assert.equal(result.stored["fhara-theme"], "flamingo");
  assert.equal(result.attrs["data-palette"], "flamingo");
  assert.equal(result.attrs["data-theme"], "light");
  assert.equal(result.style.colorScheme, "light");
  assert.equal(result.classes.has("dark"), false);
});

test("Glacier survives a reload and stays a light palette", () => {
  const result = bootWith({ stored: { "fhara-theme": "glacier" }, osDark: true });
  assert.equal(result.stored["fhara-theme"], "glacier");
  assert.equal(result.attrs["data-palette"], "glacier");
  assert.equal(result.attrs["data-theme"], "light");
  assert.equal(result.style.colorScheme, "light");
  assert.equal(result.classes.has("dark"), false);
});

test("Lagoon survives a reload and stays a light palette", () => {
  const result = bootWith({ stored: { "fhara-theme": "lagoon" }, osDark: true });
  assert.equal(result.stored["fhara-theme"], "lagoon");
  assert.equal(result.attrs["data-palette"], "lagoon");
  assert.equal(result.attrs["data-theme"], "light");
  assert.equal(result.style.colorScheme, "light");
  assert.equal(result.classes.has("dark"), false);
});

test("Paper and Graphite still boot as before", () => {
  const paper = bootWith({ stored: { "fhara-theme": "light" }, osDark: true });
  assert.equal(paper.attrs["data-palette"], "paper");
  assert.equal(paper.attrs["data-theme"], "light");
  assert.equal(paper.classes.has("dark"), false);

  const graphite = bootWith({ stored: { "fhara-theme": "dark" } });
  assert.equal(graphite.attrs["data-palette"], "paper");
  assert.equal(graphite.attrs["data-theme"], "dark");
  assert.equal(graphite.classes.has("dark"), true);
  assert.equal(graphite.style.colorScheme, "dark");
});

test("an old theme key still migrates when there is no saved preference", () => {
  const migrated = bootWith({ legacy: { theme: "dark" } });
  assert.equal(migrated.stored["fhara-theme"], "dark");
  assert.equal(migrated.classes.has("dark"), true);

  const system = bootWith({ stored: { "fhara-theme": "system" }, osDark: true });
  assert.equal(system.attrs["data-theme"], "dark");
  assert.equal(system.classes.has("dark"), true);
  assert.equal(system.attrs["data-palette"], "paper");
});
