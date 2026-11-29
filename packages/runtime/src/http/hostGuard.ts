/**
 * Host and origin guard for the local backend listener (`src/server.ts`).
 *
 * The UI's own `/api/*` routes are guarded per handler by
 * `apps/web/lib/requestGuard.ts`. This is the same decision for the listener
 * those routes are served from and that the web client and the worker actually
 * talk to. Keep the two in step.
 *
 * The rules, and why:
 *
 *  1. `Host` must name this machine (loopback) or a host `FHARA_ALLOWED_HOSTS`
 *     lists. A page on `evil.example` that rebinds that name to 127.0.0.1 still
 *     sends `Host: evil.example`, so it is refused. The SPA reaches the backend
 *     on 127.0.0.1:8787 and the Vite proxy forwards `localhost:3000`; both are
 *     loopback.
 *  2. A write must not come from another site. The SPA and the backend are on
 *     different ports (3000 -> 8787), so "same origin" cannot mean "same port"
 *     here: a loopback origin on any port is allowed and any other origin is
 *     refused. That is what stops `https://evil.example` from driving
 *     `/local/mutation`, `approvals.approve` included. The browser labels
 *     `localhost:3000` -> `127.0.0.1:8787` `Sec-Fetch-Site: cross-site`
 *     because the host names differ, so that header is a veto only when the
 *     request carries no `Origin` at all; an allowed `Origin` is the decision.
 *  3. A request with no `Origin` at all is a non-browser client (the worker,
 *     curl, CI). It is allowed when `Host` is, unless `Sec-Fetch-Site` says a
 *     browser meant it cross-site.
 *
 * Pure and dependency-free: no imports, no env read at module scope (`env` is a
 * parameter so the tests can drive it). No regex, per the repository rule.
 */

/** The headers a guard needs; `IncomingHttpHeaders` satisfies it. */
export type GuardHeaders = Record<string, string | string[] | undefined>;

export type GuardVerdict = { ok: true } | { ok: false; status: number; reason: string };

const LOOPBACK_HOSTNAMES = ["localhost", "127.0.0.1", "[::1]"];
const SAFE_METHODS = ["GET", "HEAD", "OPTIONS"];
const HOST_NAME_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789.-_";

function headerValue(headers: GuardHeaders, name: string): string | null {
  const raw = headers[name] ?? headers[name.toLowerCase()];
  if (typeof raw === "string") return raw;
  if (Array.isArray(raw) && raw.length > 0) return raw[0];
  return null;
}

function isHostName(value: string): boolean {
  if (!value) return false;
  for (const char of value) {
    if (!HOST_NAME_CHARS.includes(char)) return false;
  }
  return true;
}

function isPort(value: string): boolean {
  if (!value || value.length > 5) return false;
  for (const char of value) {
    if (char < "0" || char > "9") return false;
  }
  return true;
}

/** Split `host[:port]` into lower-case parts (an IPv6 literal stays bracketed). */
export function splitHostHeader(value: string): { hostname: string; port: string } | null {
  const trimmed = value.trim().toLowerCase();
  if (!trimmed) return null;
  if (trimmed.startsWith("[")) {
    const close = trimmed.indexOf("]");
    if (close < 2) return null;
    const hostname = trimmed.slice(0, close + 1);
    const rest = trimmed.slice(close + 1);
    if (!rest) return { hostname, port: "" };
    if (!rest.startsWith(":")) return null;
    const port = rest.slice(1);
    if (!isPort(port)) return null;
    return { hostname, port };
  }
  const colon = trimmed.indexOf(":");
  const hostname = colon === -1 ? trimmed : trimmed.slice(0, colon);
  if (!isHostName(hostname)) return null;
  if (colon === -1) return { hostname, port: "" };
  const port = trimmed.slice(colon + 1);
  return isPort(port) ? { hostname, port } : null;
}

function extraAllowedHosts(env: Record<string, string | undefined>): string[] {
  return (env.FHARA_ALLOWED_HOSTS ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
}

/** True when the `Host` header names this machine or an explicitly allowed host. */
export function isAllowedHost(
  hostHeader: string | null,
  env: Record<string, string | undefined> = process.env
): boolean {
  if (!hostHeader) return false;
  const parts = splitHostHeader(hostHeader);
  if (!parts) return false;
  if (LOOPBACK_HOSTNAMES.includes(parts.hostname)) return true;
  const full = parts.port ? `${parts.hostname}:${parts.port}` : parts.hostname;
  return extraAllowedHosts(env).some((allowed) => allowed === full || allowed === parts.hostname);
}

/** True when an `Origin` header names this machine or an explicitly allowed host. */
export function isAllowedOrigin(
  origin: string | null,
  env: Record<string, string | undefined> = process.env
): boolean {
  // `null` is a sandboxed frame or a file:// page: never a Fhara UI.
  if (!origin || origin === "null") return false;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  const hostname = url.hostname.toLowerCase();
  if (LOOPBACK_HOSTNAMES.includes(hostname)) return true;
  const defaultPort = url.protocol === "https:" ? "443" : "80";
  const withPort = `${hostname}:${url.port || defaultPort}`;
  const listed = extraAllowedHosts(env);
  return listed.includes(withPort) || listed.includes(hostname);
}

/**
 * The one verdict the listener needs: `{ ok: true }`, or a 403 with the reason
 * to send back.
 */
export function checkRequest(
  method: string,
  headers: GuardHeaders,
  env: Record<string, string | undefined> = process.env
): GuardVerdict {
  if (!isAllowedHost(headerValue(headers, "host"), env)) {
    return {
      ok: false,
      status: 403,
      reason: "Host not allowed. Add it to FHARA_ALLOWED_HOSTS if you serve Fhara on this address.",
    };
  }
  const upper = (method || "GET").toUpperCase();
  if (SAFE_METHODS.includes(upper)) return { ok: true };
  const origin = headerValue(headers, "origin");
  if (!origin) {
    const site = headerValue(headers, "sec-fetch-site");
    if (site && site !== "same-origin" && site !== "same-site" && site !== "none") {
      return { ok: false, status: 403, reason: "Cross-site request rejected." };
    }
    return { ok: true };
  }
  // An `Origin` the guard allows decides on its own: the worker and curl send
  // none, and a page on another site never carries a loopback one. `Sec-Fetch-Site`
  // is not consulted here because the SPA (`localhost:3000`) reaching the
  // backend (`127.0.0.1:8787`) is labelled cross-site by name, not by machine.
  if (!isAllowedOrigin(origin, env)) {
    return { ok: false, status: 403, reason: "Cross-site request rejected." };
  }
  return { ok: true };
}
