/**
 * The name a thread takes from its first request.
 *
 * A chat started with "+" has no name of its own, so every row in the sidebar
 * read "Chat" (`conversationShown` falls back to it) and a list of ten threads
 * said nothing about any of them. The first user message names the thread
 * instead, once: the user wrote the request, so the request is what they look
 * for in the list. A rename (`threads.rename`) sets the title first and stands;
 * every later message leaves it alone.
 *
 * The title comes from the first message, never from the agent's reply: a reply
 * says what an agent did about the request, not what was asked.
 */
import type { MutationCtx } from "@fhara/runtime/functions";
import type { Id } from "@fhara/runtime/data";
import { syncConversationThread } from "./threadIndex";

/** Most characters a title carries; a longer request is cut on a word. */
export const THREAD_TITLE_MAX = 60;

/** A cut never falls before this, so a title is not a two-word stub. */
const MIN_CUT = 24;

/** Untitled conversations one heal names, so a long history cannot stall it. */
export const TITLE_BACKFILL_LIMIT = 50;

/** First messages the heal reads before it gives up on naming a thread. */
const FIRST_MESSAGES = 5;

/** Markdown marks that never start a title (heading and list markers). */
const LEADING_MARKS = "#-*>";

/** The first line of a request, with its markdown marker and runs of space dropped. */
export function firstLineOf(content: string): string {
  for (const raw of content.split("\n")) {
    const line = raw.split("\t").join(" ").trim();
    if (!line) continue;
    let start = 0;
    while (start < line.length && LEADING_MARKS.indexOf(line.charAt(start)) >= 0) start += 1;
    const unmarked = line.slice(start).trim();
    return (unmarked || line).split(" ").filter(Boolean).join(" ");
  }
  return "";
}

/** A thread's title from its first message: one line, at most THREAD_TITLE_MAX. */
export function titleFromMessage(content: string, max = THREAD_TITLE_MAX): string | null {
  const line = firstLineOf(content);
  if (!line) return null;
  if (line.length <= max) return line;
  const cut = line.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return (space >= MIN_CUT ? cut.slice(0, space) : cut).trim();
}

/**
 * Name a conversation from the message just written, when it has no title yet.
 *
 * Personal conversations keep their agent's name and have no thread row, and a
 * legacy conversation attached to a task is listed as the task, so both are
 * left alone. The thread row follows through the one writer that derives it.
 */
export async function titleConversationFromMessage(
  ctx: MutationCtx,
  conversationId: Id<"conversations"> | undefined,
  content: string,
): Promise<void> {
  if (!conversationId) return;
  const conversation = await ctx.db.get(conversationId);
  if (!conversation || !conversation.projectId || conversation.taskId) return;
  if (conversation.title?.trim()) return;
  const title = titleFromMessage(content);
  if (!title) return;
  await ctx.db.patch(conversationId, { title });
  await syncConversationThread(ctx, conversationId);
}

/**
 * Name the project's conversations that still read "Chat", each from its own
 * first user message — the threads written before titles were derived. Bounded
 * by `limit` and by the conversations one read returns, and it writes through
 * the same writer as the live path, so the index still has one source.
 */
export async function backfillConversationTitles(
  ctx: MutationCtx,
  projectId: Id<"projects">,
  limit = TITLE_BACKFILL_LIMIT,
): Promise<number> {
  const conversations = await ctx.db
    .query("conversations")
    .withIndex("by_project", (q) => q.eq("projectId", projectId))
    .take(limit * 4);
  let named = 0;
  for (const conversation of conversations) {
    if (named >= limit) break;
    if (conversation.title?.trim() || conversation.taskId) continue;
    const head = await ctx.db
      .query("messages")
      .withIndex("by_conversation", (q) => q.eq("conversationId", conversation._id))
      .order("asc")
      .take(FIRST_MESSAGES);
    const first = head.find((message) => message.authorType === "user" && message.content.trim());
    if (!first) continue;
    const title = titleFromMessage(first.content);
    if (!title) continue;
    await ctx.db.patch(conversation._id, { title });
    await syncConversationThread(ctx, conversation._id);
    named += 1;
  }
  return named;
}
