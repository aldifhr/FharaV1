import { DelegationSchema, DraftSchema, ReviewSchema } from "./schemas";

export function extractJson(content: string): unknown {
  for (let start = content.indexOf("{"); start >= 0; start = content.indexOf("{", start + 1)) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let index = start; index < content.length; index += 1) {
      const character = content[index];
      if (inString) {
        if (escaped) escaped = false;
        else if (character === "\\") escaped = true;
        else if (character === "\"") inString = false;
      } else if (character === "\"") {
        inString = true;
      } else if (character === "{") {
        depth += 1;
      } else if (character === "}") {
        depth -= 1;
        if (depth === 0) {
          try {
            return JSON.parse(content.slice(start, index + 1));
          } catch {
            break;
          }
        }
      }
    }
  }
  return null;
}

export interface DraftFile {
  filePath: string;
  newContent: string;
}

export function parseDraft(content: string): { files: DraftFile[] } | null {
  const parsed = extractJson(content);
  if (!parsed || typeof parsed !== "object") return null;
  const value = parsed as Record<string, unknown>;
  // {"files":[]} is a valid response meaning "no files to change"
  if (Array.isArray(value.files) && value.files.length === 0) return { files: [] };
  const candidates: unknown[] = [];
  if (parsed && typeof parsed === "object") {
    const value = parsed as Record<string, unknown>;
    candidates.push(value);
    if (Array.isArray(value.files)) candidates.push(...value.files);
  }
  const files: DraftFile[] = [];
  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== "object") continue;
    const value = candidate as Record<string, unknown>;
    if (typeof value.filePath === "string" && typeof value.newContent === "string") {
      files.push({ filePath: value.filePath, newContent: value.newContent });
    }
    if (Array.isArray(candidate)) {
      for (const item of candidate) {
        if (!item || typeof item !== "object") continue;
        const entry = item as Record<string, unknown>;
        if (typeof entry.filePath === "string" && typeof entry.newContent === "string") {
          files.push({ filePath: entry.filePath, newContent: entry.newContent });
        }
      }
    }
  }
  const unique = new Map<string, DraftFile>();
  for (const file of files) unique.set(file.filePath, file);
  if (unique.size === 0) return null;
  const draft = { files: Array.from(unique.values()) };
  return DraftSchema.safeParse(draft).success ? draft : null;
}

export type ReviewFinding = {
  severity: "critical" | "high" | "medium" | "low";
  filePath: string;
  description: string;
  suggestion: string;
};

export type ReviewResult = {
  verdict: "approved" | "changes_requested";
  findings: ReviewFinding[];
  snapshotId?: string;
};

/** Every top-level JSON object in the content, in order. */
function extractJsonObjects(content: string, limit = 20): unknown[] {
  const found: unknown[] = [];
  let rest = content;
  while (found.length < limit) {
    const start = rest.indexOf("{");
    if (start < 0) break;
    const parsed = extractJson(rest.slice(start));
    if (parsed === null) break;
    found.push(parsed);
    // Advance one character: nested objects are visited too, callers
    // pick the first object that has the shape they need.
    rest = rest.slice(start + 1);
  }
  return found;
}

const SEVERITIES = ["critical", "high", "medium", "low"] as const;

function normalizeSeverity(value: unknown): ReviewFinding["severity"] {
  const text = String(value ?? "").toLowerCase();
  if ((SEVERITIES as readonly string[]).includes(text)) return text as ReviewFinding["severity"];
  if (text === "blocker" || text === "major" || text === "error") return "high";
  if (text === "minor" || text === "warning") return "medium";
  return "low"; // info, nit, suggestion, missing
}

/**
 * Parse a review verdict. Tolerant of the shapes models actually return:
 * prose or markup around the JSON, a nested object before the verdict
 * object, findings missing "suggestion"/"filePath", or severities like
 * "info"/"major". The verdict itself must be explicit.
 */
export function parseReview(content: string): ReviewResult | null {
  for (const parsed of extractJsonObjects(content)) {
    if (!parsed || typeof parsed !== "object") continue;
    const candidate = parsed as { verdict?: unknown; findings?: unknown };
    const verdict = typeof candidate.verdict === "string" ? candidate.verdict.trim().toLowerCase() : "";
    if (verdict !== "approved" && verdict !== "changes_requested") continue;
    const rawFindings = Array.isArray(candidate.findings) ? candidate.findings : [];
    const findings: ReviewFinding[] = [];
    for (const finding of rawFindings) {
      if (typeof finding === "string") {
        findings.push({ severity: "low", filePath: "", description: finding, suggestion: "" });
        continue;
      }
      if (typeof finding !== "object" || finding === null) continue;
      const value = finding as Record<string, unknown>;
      const description =
        typeof value.description === "string" ? value.description : typeof value.issue === "string" ? value.issue : "";
      if (!description) continue;
      findings.push({
        severity: normalizeSeverity(value.severity),
        filePath: typeof value.filePath === "string" ? value.filePath : typeof value.file === "string" ? value.file : "",
        description,
        suggestion: typeof value.suggestion === "string" ? value.suggestion : typeof value.fix === "string" ? value.fix : "",
      });
    }
    return ReviewSchema.safeParse({ verdict, findings }).success
      ? { verdict: verdict as ReviewResult["verdict"], findings }
      : null;
  }
  return null;
}

export function parseDelegation(content: string): {
  delegationRecommendation?: { targetCapability: string; reason: string; priority?: "high" | "medium" | "low" };
  findings?: string[];
} | null {
  const parsed = extractJson(content);
  if (!parsed || typeof parsed !== "object") return null;
  const value = parsed as Record<string, unknown>;
  const result: any = {};
  if (value.delegationRecommendation && typeof value.delegationRecommendation === "object") {
    const d = value.delegationRecommendation as Record<string, unknown>;
    if (typeof d.targetCapability === "string" && typeof d.reason === "string") {
      result.delegationRecommendation = {
        targetCapability: d.targetCapability,
        reason: d.reason,
        priority: d.priority as any,
      };
    }
  }
  if (Array.isArray(value.findings)) {
    result.findings = (value.findings as unknown[]).filter((f) => typeof f === "string");
  }
  const checked = DelegationSchema.safeParse(result);
  return checked.success && Object.keys(result).length ? result : null;
}

/**
 * The first file path a prompt or command mentions.
 *
 * Segment-aware, and the extension is matched whole: "package.json" must not
 * come back as "package.js" (the `jsx?` alternative matched first and left
 * the "on"), and a match never starts mid-path at a "/". A DemoApp fix run
 * hinted "/package.js", a path that does not exist, so the fixer explored the
 * repository from a wrong file.
 */
const FILE_HINT = /(?:[\w.-]+\/)*[\w.-]+\.(?:tsx|ts|jsx|js|json|css|html|md)(?![\w])/i;

export function extractFileHint(command: string): string | null {
  const match = command.match(FILE_HINT);
  return match ? match[0] : null;
}

/**
 * Remove the delegation JSON block from LLM response text before it is
 * posted to user-facing chat. The delegation recommendation is internal
 * routing metadata; leaking it ("{"delegationRecommendation":...}") into
 * the conversation was a recurring UI defect. Only a delegation-shaped
 * JSON object (delegation or review verdict) is removed — other
 * JSON (e.g. draft file changes) is untouched.
 */
export function stripDelegationJson(content: string): string {
  for (let start = content.indexOf("{"); start >= 0; start = content.indexOf("{", start + 1)) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let index = start; index < content.length; index += 1) {
      const character = content[index];
      if (inString) {
        if (escaped) escaped = false;
        else if (character === "\\") escaped = true;
        else if (character === "\"") inString = false;
      } else if (character === "\"") {
        inString = true;
      } else if (character === "{") {
        depth += 1;
      } else if (character === "}") {
        depth -= 1;
        if (depth === 0) {
          let parsed: unknown;
          try {
            parsed = JSON.parse(content.slice(start, index + 1));
          } catch {
            break;
          }
          const block = content.slice(start, index + 1);
          if (parsed && typeof parsed === "object" && (parseDelegation(block) || parseReview(block))) {
            const before = content.slice(0, start).trimEnd();
            const after = content.slice(index + 1).trimStart();
            const joined = [before, after].filter(Boolean).join("\n").trim();
            return joined || "(delegation noted — see task thread)";
          }
          break;
        }
      }
    }
  }
  return content;
}

/**
 * Chat-facing text for a raw LLM response: strip the delegation JSON
 * and cap the length. The full output stays on the subtask row; what
 * reaches the conversation is a readable excerpt, never a raw dump.
 */
export function sanitizeForChat(content: string, maxChars = 1500): string {
  const stripped = stripDelegationJson(content).trim();
  if (stripped.length <= maxChars) return stripped;
  return `${stripped.slice(0, maxChars).trimEnd()}…`;
}
