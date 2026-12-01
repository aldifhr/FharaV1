export type InboxFileChange = {
  _creationTime: number;
  filePath: string;
  changeType: "new" | "modified" | "deleted";
  diff: string;
};

export function approvalPayloadObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function approvalFilePaths(payload: unknown): string[] {
  const paths = approvalPayloadObject(payload)?.filePaths;
  return Array.isArray(paths) ? paths.filter((path): path is string => typeof path === "string") : [];
}

export function newestApprovalFileChanges(
  rows: readonly InboxFileChange[],
  paths: readonly string[]
): InboxFileChange[] {
  const byPath = new Map<string, InboxFileChange>();
  for (const row of rows) {
    if (paths.length > 0 && !paths.includes(row.filePath)) continue;
    const previous = byPath.get(row.filePath);
    if (!previous || previous._creationTime <= row._creationTime) byPath.set(row.filePath, row);
  }
  return [...byPath.values()].sort((a, b) => a.filePath.localeCompare(b.filePath));
}

export function approvalHasSecretFinding(payload: unknown): boolean {
  const flags = approvalPayloadObject(payload)?.flags;
  return Array.isArray(flags) && flags.includes("secret_detected");
}

export function approvalMetricLabel(value: unknown): string {
  if (typeof value !== "string") return "Not reported";
  if (value === "passed") return "Passed";
  if (value === "failed") return "Failed";
  if (value === "not run") return "Not run";
  return value;
}
