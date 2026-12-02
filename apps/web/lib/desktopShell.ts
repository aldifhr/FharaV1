/**
 * Whether this window is the desktop (Electron) shell. `electron/preload.cjs`
 * exposes `window.fharaDesktop` there and nowhere else, so a browser tab served
 * by the same dev server never sees it.
 *
 * What starts a program on this computer stays desktop-only: opening the project
 * folder in the terminal app is offered from the desktop shell alone, and a
 * browser tab shows no Terminal row at all. `scope` is a parameter so the check
 * is unit-tested without a DOM (tests/unit/desktopShell.test.mjs).
 */
export type DesktopScope =
  | { fharaDesktop?: { selectFolder: () => Promise<string | null> } }
  | undefined
  | null;

export function isDesktopShell(
  scope: DesktopScope = typeof window === "undefined" ? undefined : window,
): boolean {
  return Boolean(scope?.fharaDesktop);
}
