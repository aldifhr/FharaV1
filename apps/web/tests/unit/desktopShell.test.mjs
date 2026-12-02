// The desktop-only gate: a terminal on this computer is offered from the
// Electron shell, never from a browser tab on the same dev server.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isDesktopShell } from "../../lib/desktopShell.ts";

const desktop = { fharaDesktop: { selectFolder: async () => null } };

test("the preload bridge means the desktop shell", () => {
  assert.equal(isDesktopShell(desktop), true);
});

test("a browser tab has no bridge, so it is not the desktop shell", () => {
  assert.equal(isDesktopShell({}), false);
  assert.equal(isDesktopShell(undefined), false);
  assert.equal(isDesktopShell(null), false);
  // Outside a DOM (any test or server render) there is no window to ask.
  assert.equal(isDesktopShell(), false);
});
