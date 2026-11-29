/**
 * Who a chat message addresses by an inline "@Role" or "@Name" written by hand.
 *
 * The mention menu sends agent ids (`preferredAgentIds`); a mention TYPED into
 * the box sends only text, so before this a message addressed to "@Backend" or
 * "@DevOps" was routed as if nobody had been addressed and the CTO answered it.
 * A typed mention is as binding as a picked one: the same `resolveRoleKey` that
 * every role menu reads turns "@Backend Developer" or "@support" into its live
 * role, and the agent's own name matches too.
 *
 * The name is read as a run of words, not as one token: the menu inserts
 * `roleLabel(role)` verbatim (`useDraftMentions`), and that label can hold a
 * slash ("UI/UX Designer") or a space ("Project Lead"). A token scan stopped at
 * the slash, so the same text addressed the Designer when it came from the menu
 * and nobody when it was typed. Explicit character scanning, no regex.
 *
 * Pure; unit-tested in mentions.test.ts.
 */
import { resolveRoleKey } from "../roles";

type Mentionable = { _id: string; name: string; role: string };

/** Characters that may sit around a mention; none of them is part of a name. */
const EDGE_CHARS = "\"'`()[]{}<>,;:!?*_~|\\";

/** Longest run of words a role name or title spans: "UI/UX Designer", "Backend Developer". */
const MAX_WORDS = 3;

const SPACES = " \t\n\r\f\v";

/** Drop quotes, brackets, a trailing comma, and the dot that ends a sentence. */
function trimEdges(word: string): string {
  let start = 0;
  let end = word.length;
  while (start < end && EDGE_CHARS.includes(word[start] as string)) start += 1;
  while (end > start) {
    const last = word[end - 1] as string;
    if (!EDGE_CHARS.includes(last) && last !== ".") break;
    end -= 1;
  }
  return word.slice(start, end);
}

/** The first words after `start`, cut at whitespace and stripped of mention syntax. */
function wordsAfter(text: string, start: number): string[] {
  const words: string[] = [];
  let index = start;
  while (index < text.length && words.length < MAX_WORDS) {
    if (SPACES.includes(text[index] as string)) {
      index += 1;
      continue;
    }
    let word = "";
    while (index < text.length && !SPACES.includes(text[index] as string)) {
      word += text[index];
      index += 1;
    }
    const cleaned = trimEdges(word);
    if (!cleaned) break;
    words.push(cleaned);
  }
  return words;
}

export function mentionTargets<T extends Mentionable>(text: string, pool: T[], alreadyPicked: T[] = []): T[] {
  const targets: T[] = [];
  const taken = new Set(alreadyPicked.map((a) => String(a._id)));
  let at = text.indexOf("@");
  while (at >= 0) {
    const words = wordsAfter(text, at + 1);
    let claimed = false;
    // Longest first, so "@QA Engineer" is that role and not a shorter prefix of it.
    for (let count = Math.min(MAX_WORDS, words.length); count >= 1 && !claimed; count -= 1) {
      const slice = words.slice(0, count).join(" ").toLowerCase();
      const key = resolveRoleKey(slice);
      const agent =
        (key ? pool.find((a) => resolveRoleKey(a.role) === key) : undefined) ??
        pool.find((a) => a.name.trim().toLowerCase() === slice);
      if (!agent) continue;
      // This "@" addresses that agent even when it was already picked: a shorter
      // slice must not be tried instead and address somebody else.
      claimed = true;
      if (taken.has(String(agent._id))) continue;
      taken.add(String(agent._id));
      targets.push(agent);
    }
    at = text.indexOf("@", at + 1);
  }
  return targets;
}
