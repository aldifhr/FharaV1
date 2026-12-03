import type { LLMCallOptions, LLMMessage, LLMProvider, LLMResult } from "@/llm";

export interface Tracker {
  active: number;
  peak: number;
  calls: number;
}

export function makeTracker(): Tracker {
  return { active: 0, peak: 0, calls: 0 };
}

/** Provider that answers after a delay and tracks real overlap. */
export function delayProvider(tracker: Tracker, delayMs: number): LLMProvider {
  return {
    complete: (
      _messages: LLMMessage[],
      _model?: string,
      opts?: LLMCallOptions
    ) => {
      tracker.calls += 1;
      tracker.active += 1;
      tracker.peak = Math.max(tracker.peak, tracker.active);
      return new Promise<LLMResult>((resolve, reject) => {
        const timer = setTimeout(() => {
          tracker.active -= 1;
          resolve({ content: "ok", inputTokens: 1, outputTokens: 1 });
        }, delayMs);
        opts?.signal?.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            tracker.active -= 1;
            reject(new Error("LLM request aborted by caller"));
          },
          { once: true }
        );
      });
    },
  } as unknown as LLMProvider;
}

/** Provider that never answers until the caller's signal aborts. */
export function hangProvider(tracker: Tracker): LLMProvider {
  return {
    complete: (
      _messages: LLMMessage[],
      _model?: string,
      opts?: LLMCallOptions
    ) => {
      tracker.calls += 1;
      return new Promise<LLMResult>((_resolve, reject) => {
        opts?.signal?.addEventListener(
          "abort",
          () => reject(new Error("LLM request aborted by caller")),
          { once: true }
        );
        // Safety net: if the abort never reaches the provider the test
        // must fail on its assertions, not hang the suite.
        setTimeout(
          () => reject(new Error("hang provider safety timeout")),
          8_000
        );
      });
    },
  } as unknown as LLMProvider;
}
