/**
 * Opt-in, paid: real-model classifier eval on the 30 prompts taken from real
 * DemoApp task history. Skipped unless EVAL_MODEL / EVAL_BASE_URL / EVAL_API_KEY
 * are set, so `npm test` stays free. Run with `npm run eval:model:vitest`.
 */
import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createGlobalLLMProvider } from "@/llm";
import { classifyCommandSemantic } from "@/orchestrator/semanticClassifier";
import { EXTRA_CASES } from "./classifier.extra-cases";

const model = process.env.EVAL_MODEL;
const baseUrl = process.env.EVAL_BASE_URL;
const apiKey = process.env.EVAL_API_KEY;
const live = Boolean(model && baseUrl && apiKey);
const demoCases = EXTRA_CASES.filter((entry) => entry.id.startsWith("real-"));

describe.skipIf(!live)("real-model DemoApp classifier eval", () => {
  it(
    "classifies every real DemoApp prompt and reports accuracy",
    async () => {
      const provider = createGlobalLLMProvider({
        provider: "openai-compatible",
        model: model!,
        baseUrl: baseUrl!,
        apiKey: apiKey!,
      });
      let kindOk = 0;
      let fullOk = 0;
      let inputTokens = 0;
      let outputTokens = 0;
      const results: Array<{ id: string; expectedKind: string; actualKind: string; expectedCapability?: string; actualCapability?: string; kindOk: boolean; fullOk: boolean }> = [];
      for (const entry of demoCases) {
        const semantic = await classifyCommandSemantic(entry.command, {
          enabled: true,
          complete: async (prompt) => {
            const result = await provider.complete([{ role: "user", content: prompt }]);
            inputTokens += result.inputTokens ?? 0;
            outputTokens += result.outputTokens ?? 0;
            return { content: result.content };
          },
        });
        expect(semantic.kind).toBeTruthy();
        const kindMatch = semantic.kind === entry.expect.kind;
        const fullMatch =
          kindMatch &&
          (!entry.expect.primaryCapability || semantic.suggestedCapabilities[0] === entry.expect.primaryCapability);
        if (kindMatch) kindOk += 1;
        if (fullMatch) fullOk += 1;
        results.push({
          id: entry.id,
          expectedKind: entry.expect.kind,
          actualKind: semantic.kind,
          expectedCapability: entry.expect.primaryCapability,
          actualCapability: semantic.suggestedCapabilities[0],
          kindOk: kindMatch,
          fullOk: fullMatch,
        });
      }
      const pct = (value: number) => `${((value / demoCases.length) * 100).toFixed(1)}%`;
      console.log(`model: ${model} · cases: ${demoCases.length} · tokens in ${inputTokens} / out ${outputTokens}`);
      console.log(`DemoApp real prompts: kind ${pct(kindOk)}, full ${pct(fullOk)}`);
      if (process.env.EVAL_REPORT_PATH) {
        writeFileSync(
          process.env.EVAL_REPORT_PATH,
          JSON.stringify({ model, cases: demoCases.length, kindOk, fullOk, inputTokens, outputTokens, results }, null, 2)
        );
      }
      expect(kindOk).toBeGreaterThan(0);
    },
    300_000
  );
});
