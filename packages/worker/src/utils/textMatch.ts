/**
 * Literal text matching (AGENTS.md: no regex). A "word" is a run of letters or
 * digits; a match is whole-word and case-insensitive, so "auth" matches "auth"
 * but never "author". Phrase helpers ignore case and repeated whitespace.
 *
 * These are guards and diagnostics only: nothing here chooses a role or a
 * capability (plans 019 and 021).
 */

function isWordChar(ch: string): boolean {
  return (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || (ch >= "0" && ch <= "9");
}

/** Lowercased runs of letters/digits, in order ("sign-in" → ["sign", "in"]). */
export function words(text: string): string[] {
  const out: string[] = [];
  let current = "";
  for (const ch of text) {
    if (isWordChar(ch)) current += ch;
    else if (current) {
      out.push(current.toLowerCase());
      current = "";
    }
  }
  if (current) out.push(current.toLowerCase());
  return out;
}

/** True when any of `candidates` appears as a whole word. */
export function hasAnyWord(text: string, candidates: readonly string[]): boolean {
  const found = new Set(words(text));
  return candidates.some((candidate) => found.has(candidate.toLowerCase()));
}

/** A name split on "-" and "_" only ("frontend-development" → two tokens). */
export function nameTokens(name: string): string[] {
  return name.split("-").flatMap((part) => part.split("_")).filter(Boolean);
}
