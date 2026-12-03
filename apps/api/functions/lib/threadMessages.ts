/**
 * Reading one thread's messages: the thread's own bubbles plus, when a task
 * was started from a chat, the chat before it — the same merge
 * `messages.listByTask` shows in the timeline.
 *
 * Both readers live here so the chat prompt (chatContext.getContext) and the
 * context gauge count the same thread.
 */
import type { QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { CONTEXT_MEASURE_LIMIT } from "./threadContext";

export interface ThreadMessagesRef {
  /** The thread's task, for a task thread. */
  taskId?: Id<"tasks">;
  /** The thread's conversation, or the chat a task was started from. */
  conversationId?: Id<"conversations">;
}

/**
 * The thread's messages, newest first: `limit` per source. A thread's chat
 * turns carry its taskId already (messages.insertThreadMessage), so what the
 * conversation adds to a task thread is only the chat before the task; another
 * task started from the same chat is another thread and stays out.
 */
export async function threadMessagesDesc(
  ctx: Pick<QueryCtx, "db">,
  ref: ThreadMessagesRef,
  limit = 200
): Promise<Doc<"messages">[]> {
  const own = ref.taskId
    ? await ctx.db
        .query("messages")
        .withIndex("by_task", (q) => q.eq("taskId", ref.taskId!))
        .order("desc")
        .take(limit)
    : [];
  const conversation = ref.conversationId
    ? await ctx.db
        .query("messages")
        .withIndex("by_conversation", (q) => q.eq("conversationId", ref.conversationId!))
        .order("desc")
        .take(limit)
    : [];
  const ownIds = new Set(own.map((m) => m._id));
  const merged = ref.taskId
    ? [...own, ...conversation.filter((m) => !ownIds.has(m._id) && !m.taskId)]
    : conversation;
  return merged.sort((a, b) => b._creationTime - a._creationTime).slice(0, limit);
}

/**
 * What the thread still carries after a compaction: the contents written
 * after `after`, newest first, bounded by the measurement limit. A thread
 * whose tail is longer than that measures what it read; compaction then
 * summarises the whole tail and the measurement drops by itself.
 */
export async function threadContentsSince(
  ctx: Pick<QueryCtx, "db">,
  ref: ThreadMessagesRef,
  after: number
): Promise<string[]> {
  const rows = await threadMessagesDesc(ctx, ref, CONTEXT_MEASURE_LIMIT);
  return rows.filter((m) => m._creationTime > after).map((m) => m.content);
}


/**
 * Drop the `--- File: <path> ---` blocks `attachMentionedFiles` appends, so a
 * repeated file attachment does not accumulate in the thread's prompt.
 */
export function stripFileAttachments(content: string): string {
  return content.replace(/\n\n--- File: [^\n]+ ---\n[\s\S]*?(?=\n\n--- File: |\s*$)/g, "").trim();
}
