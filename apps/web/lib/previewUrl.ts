/**
 * Resolve the Preview tab's address from real data. There is no hardcoded
 * port: a project URL wins, then the URL QA actually reached in this task,
 * then the project's dev URL.
 */

export type PreviewUrlSource = "qa" | "task" | "dev";

export interface PreviewUrlResult {
  url: string | null;
  source: PreviewUrlSource | null;
}

type EventLike = { type?: unknown; payload?: unknown };

/** Accept only absolute http(s) URLs; never render arbitrary event text as a link. */
function absoluteHttpUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const candidate = value.trim();
  if (!candidate) return null;
  const firstToken = candidate.includes(" ") ? candidate.slice(0, candidate.indexOf(" ")) : candidate;
  try {
    const parsed = new URL(firstToken);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return firstToken;
  } catch {
    return null;
  }
}

function configuredUrl(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  return absoluteHttpUrl(value);
}

/**
 * The address a person typed into the browser: a bare "host:port" is read as
 * http (what a dev server prints), and anything else that is not http(s) —
 * `javascript:`, `file:` — is refused. `resolvePreviewUrl` stays strict about
 * configured values; this is only for what someone types in the address bar.
 */
export function browsableAddress(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const candidate = value.trim();
  if (!candidate) return null;
  const absolute = candidate.includes("://") ? candidate : `http://${candidate}`;
  try {
    const parsed = new URL(absolute);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/** Newest successful QA reachability URL in an oldest-first event list. */
export function qaUrlFromEvents(events: readonly EventLike[]): string | null {
  let found: string | null = null;
  for (const event of events) {
    if (!event || event.type !== "task.check") continue;
    const payload = event.payload as { label?: unknown; status?: unknown; details?: unknown } | null;
    if (!payload || payload.label !== "application reachable" || payload.status !== "passed") continue;
    const url = absoluteHttpUrl(payload.details);
    if (url) found = url;
  }
  return found;
}

export function resolvePreviewUrl(input: {
  qaUrl?: unknown;
  devUrl?: unknown;
  events?: readonly EventLike[];
}): PreviewUrlResult {
  const qaUrl = configuredUrl(input.qaUrl);
  if (qaUrl) return { url: qaUrl, source: "qa" };
  const taskUrl = qaUrlFromEvents(input.events ?? []);
  if (taskUrl) return { url: taskUrl, source: "task" };
  const devUrl = configuredUrl(input.devUrl);
  if (devUrl) return { url: devUrl, source: "dev" };
  return { url: null, source: null };
}
