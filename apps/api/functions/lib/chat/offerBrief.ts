/**
 * The concrete Create task offer for a chat write request (chat-offer lane).
 * Pure: no Convex or Node APIs.
 *
 * No word table decides an intent or a plan shape (AGENTS.md): the classifier
 * reads the request, and the reply states its own plan. This module keeps only
 * what a request states as a fact — the file name it names — and the wording of
 * the reply.
 */

/** A file name with an extension ("index.html", "src/app.tsx"): a path, not a word. */
const FILE_NAME =
  /(?:^|[\s"'`(])((?:[\w.-]+\/)*[\w-]+(?:\.[\w-]+)*\.[a-z][a-z0-9]{0,5})(?=$|[\s"'`),;:?!]|\.(?:\s|$))/i;

/** The first file the request names ("index.html"), or null. */
export function requestedFile(text: string): string | null {
  const m = FILE_NAME.exec(text);
  return m ? m[1].replace(/^\.\//, "") : null;
}

/** The prefilled task brief: the user's request, word for word. */
export function buildOfferBrief(request: string): string | undefined {
  const ask = request.trim();
  return ask || undefined;
}

/** The words the reply uses to hand a write over (shared by every chat prompt). */
export const CHAT_CANNOT_WRITE_LINE = "Chat can't change files. Want me to create a task for it?";

/**
 * Prompt rule for a reply that turns out to need file writes (shared by
 * project and personal chat). Never "read-only session", never "create a task
 * yourself", never a question the repo answers. The plan line is the model's own.
 */
export function writeNeededGuidance(): string {
  return [
    "If the request needs files created or changed, make a concrete offer instead of telling the user to create a task themselves:",
    "keep the artifact the user named: a standalone file stays that file (plain HTML for .html), even when this repo uses a framework; use the repo's stack only for work on its existing code, and never ask the user for something the repo answers,",
    'state the plan in one line (e.g. "I\'ll add a plain HTML index.html at the repo root."),',
    `then end with "${CHAT_CANNOT_WRITE_LINE}" (in the user's language). Replying "gas" or pressing Create task under your reply starts it.`,
    "Describe the limit in plain words (chat can't change files), never as a mode or a session.",
  ].join(" ");
}
