/**
 * The browser talks to the Convex deployment. Vite has no server-side env
 * inlining, so `vite.config.mts` injects this constant, and it falls back to a
 * local deployment's own port (3210).
 */
declare const __CONVEX_URL__: string;

export function convexUrl(): string {
  if (typeof process !== "undefined" && process.env.CONVEX_URL) return process.env.CONVEX_URL;
  if (typeof __CONVEX_URL__ === "string" && __CONVEX_URL__) return __CONVEX_URL__;
  return "http://127.0.0.1:3210";
}
