/**
 * The route name a `/api/<name>` request asks for, or null when the URL is
 * not an API path. Pure, so the Vite middleware and its unit test share one
 * parser: `/api/project-files?projectId=x` answers "project-files".
 */
const API_PREFIX = "/api/";

export function apiRouteName(url: string): string | null {
  if (!url.startsWith(API_PREFIX)) return null;
  let rest = url.slice(API_PREFIX.length);
  const query = rest.indexOf("?");
  if (query !== -1) rest = rest.slice(0, query);
  const hash = rest.indexOf("#");
  if (hash !== -1) rest = rest.slice(0, hash);
  const slash = rest.indexOf("/");
  const name = slash === -1 ? rest : rest.slice(0, slash);
  return name || null;
}
