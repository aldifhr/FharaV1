/**
 * Thread compaction (lib/threadContext.ts): when a thread's context reaches
 * the gauge's limit, its older turns are replaced by a summary and the newest
 * turns stay verbatim — the prompt then carries the summary + the turns after
 * the cutoff, and the gauge reads small again.
 *
 * The summary is one call to the pool's cheapest model. When no model answers
 * (or none is configured) the deterministic digest replaces it, so a full
 * thread always compacts and a failed summary never fails the reply.
 */
import type { ActionCtx } from "@fhara/runtime/functions";
import type { Id } from "@fhara/runtime/data";
import { internal } from "@fhara/runtime/api";
import type { PoolConnectionPayload } from "./llmResolver";
import { cheapestChatConfig, completeWithAgent } from "./chat/llm";
import {
  COMPACTION_SYSTEM_PROMPT,
  carriedTokens,
  compactionDigest,
  compactionTranscript,
  shouldCompactContext,
  type ContextUsage,
} from "./threadContext";

export interface ThreadContextRef {
  projectId: Id<"projects">;
  /** The thread's task, for a task thread. */
  taskId?: Id<"tasks">;
  /** The thread's conversation, for a chat thread. */
  conversationId?: Id<"conversations">;
}

/** The ref as the internal functions take it (no projectId: the row knows it). */
function rowRef(ref: ThreadContextRef) {
  return {
    ...(ref.taskId ? { taskId: ref.taskId } : {}),
    ...(ref.conversationId ? { conversationId: ref.conversationId } : {}),
  };
}

/**
 * Record what this turn measured, so the thread list shows how full the
 * thread is without reading its messages again. A reading never fails a
 * reply: a thread without a row (a personal chat) records nothing.
 */
export async function recordThreadContextGauge(
  ctx: Pick<ActionCtx, "runMutation">,
  ref: ThreadContextRef,
  usage: Pick<ContextUsage, "tokens">
): Promise<void> {
  try {
    await ctx.runMutation(internal.threadContextUsage.record, {
      ...rowRef(ref),
      tokens: usage.tokens,
    });
  } catch {
    // Observability only.
  }
}

/**
 * Compact the thread when its context is full. Returns the summary this turn
 * must carry (null when the thread had nothing to compact or is not full).
 * The summary call is budget-safe by construction: it uses the same pool
 * config the turn already resolved, and any failure falls back to the digest.
 */
export async function compactThreadIfFull(
  ctx: Pick<ActionCtx, "runQuery" | "runMutation">,
  ref: ThreadContextRef,
  input: {
    usage?: Pick<ContextUsage, "percent"> | null;
    llmProviders?: PoolConnectionPayload[];
    resolveOpts?: { excludeOpencode?: boolean };
  }
): Promise<{ compacted: boolean; summary?: string }> {
  if (!shouldCompactContext(input.usage)) return { compacted: false };
  const older = await ctx.runQuery(internal.threadContextUsage.compactionInput, {
    projectId: ref.projectId,
    ...rowRef(ref),
  });
  if (older.turns.length === 0) return { compacted: false };

  let summarised = "";
  try {
    const config = await cheapestChatConfig(input.llmProviders, input.resolveOpts);
    const result = await completeWithAgent(
      COMPACTION_SYSTEM_PROMPT,
      [{ role: "user", content: compactionTranscript(older.turns) }],
      config
    );
    summarised = result.content.trim();
  } catch {
    // No model answered: the digest still bounds the thread.
  }
  const summary = summarised || compactionDigest(older.turns);
  await ctx.runMutation(internal.threadContextUsage.record, {
    ...rowRef(ref),
    // After compaction the thread carries the summary + the kept turns.
    tokens: carriedTokens(summary, older.kept),
    summary,
    summaryAt: older.summaryAt,
    summaryMessages: older.turns.length,
  });
  return { compacted: true, summary };
}
