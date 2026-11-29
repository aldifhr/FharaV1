# Classifier eval dataset

- `classifier.cases.ts` (50 hand-written intent cases) + `classifier.extra-cases.ts`
  (24 cross-language shapes + 30 real DemoApp prompts) = **104 cases**.
- `held-out.json` is frozen: 31 ids, ~1/3 of every `(kind, language)` stratum.
  **Never tune prompts, regexes, or fixtures on held-out cases, and never use
  them as few-shot examples.** Report tuning and held-out numbers separately.
- `baseline.json` freezes the current known failures; regenerate with
  `pnpm --filter @fhara/worker tsx scripts/eval-classifier.ts --update-baseline`.

## What this gate measures (changed by plan 019)

The deterministic text layer no longer decides a role. Since plan 019 the
capability — and so the agent — is chosen by the LLM classifier out of the
agent registry (`orchestrator/semanticClassifier.ts`), and a keyword table
never names one. The gate therefore scores what the deterministic layer still
owns: **kind, strategy, investigation and commands**. The per-case
`primaryCapability` labels are kept and measured against the semantic
classifier by `classifier.model.live.test.ts` (opt-in, paid) and by behaviour
tests (`tests/registryRouting.test.ts`).

Measured 2026-11-29 (plan 019), 104 cases: kind **83.7%** / full **83.7%**;
tuning 73 → **83.6% / 83.6%**; held-out 31 → **83.9% / 83.9%**; macro-F1 all
71.3%. 17 known failures, listed in `baseline.json`:

- `mul-001`…`mul-004`, `x-api-en`, `x-api-id`: kind `multi` is the model's
  decision now; the deterministic layer reads them as one change.
- `chg-013`, `chg-014` (ES/FR), `x-greet-id`, `res-006`/`x-explain-id`
  (short message vs question), `aud-004`, `real-001`, `real-002`, `real-006`,
  `real-019`, `cmd-007`: kind-boundary cases the model is expected to read.

If a case outside this list fails, that is a regression in the deterministic
kind signal. A baseline case that starts passing must be removed from the
baseline so the ratchet tightens.

- `verifyPlanReadOnly.test.ts` checks the plan structure only: a verification
  plan is read-only-locked and has no write node. `verifyExecutionReadOnly.test.ts`
  runs the executor with a QA agent, a code_change node and a fake LLM that
  proposes a write; `saveFileChange` is a STUB, so the proof is the `failed`
  result with `/Refused/`, plus the negative control where the permission
  check is mocked off and the write is reached. The check that the real git
  working tree stays clean is corroborating, not the primary assertion.

## Decision trace policy (approved 2026-11-25)

Each task gets one trace written on **every** path, including fast-path, LLM
success, invalid LLM output, budget veto and validator override. Fields: `at`,
`stage`, `choice`, `source` (`fast-path | llm | fallback | validator-override`),
`reasonCode` from a fixed enum (model prose is mapped, never stored as free
text), `proposedChoice` **in addition to** `choice` on validator override,
`model`, `tokensIn`, `tokensOut`, `decisionId`, `promptVersion`, `schemaVersion`.
No raw prompt, raw command, or tool output is stored; `traceCanary.test.ts`
pins that rule with a unique marker. Proof it is load-bearing: adding a
`rawReason` field containing the canary made that test **red once**
(2026-11-25), then the field was removed and the test is green again.

Plan 019 adds two enum values and no free text: `CAPABILITY_NOT_OFFERED` (a
proposed write with no capability the registry offers) and the existing
`FLAG_OFF`. The capability the model chose is recorded on the existing
`task.classified` payload as a bounded registry id (`capability`), next to
`kind` and `strategy`.

`taskEvents` is the existing sink. No TTL/pruning job was found in this tree:
rows live until the task/project is deleted. **Adding any free-text column to
the trace or to `taskEvents` requires the owner's explicit approval**, because
retention has no TTL. `TASK_EVENT_WINDOW_DEFAULT=500`,
`TASK_EVENT_WINDOW_MAX=1000` bound per-task reads — a long task's trace can be
cut off by that window, so the trace is NOT the sole source for measuring
decision quality; the eval datasets are. Readers: web task thread / run trace
through `taskEvents.listByTask`, `pageByTask`, `sinceByTask`
(`apps/api/functions/taskEvents.ts`), and worker/backend internals; public
queries filter by `visibleProjectIds` / `getVisibleTask`, and local mode has no
auth provider. Trace payloads must therefore stay non-sensitive.

- Hidden cases live in `hidden.cases.local.json` (gitignored, supplied by the
  owner). `pnpm --filter @fhara/worker eval:hidden` runs them once and prints
  only counts and accuracies; it has not been run.
- `pnpm --filter @fhara/worker eval:model` is a separate OPT-IN paid real-model
  eval (not in `test:evals`/CI). Its last recorded run (2026-11-25) measured
  the **v1 prompt** on model `farayag` / the 9router compatible endpoint,
  schema v1, tokens in 47,123 / out 8,751, token prices unavailable in the
  registry so reported cost is 0 (unknown, not free): tuning 73 cases kind
  **56.2%** / full **46.6%**, held-out 31 kind **64.5%** / full **58.1%**.
  The **v2 prompt** (plan 019: the registry list, fail-closed capability, multi
  from the model's own concerns) has NOT been re-measured — that run is the
  next step and costs quota. Do not quote v1 numbers as the current quality of
  the model path.
- `ORCHESTRATOR_SEMANTIC_CLASSIFIER` defaults to on since plan 019. A failed
  or unavailable model call still falls back to a read-only research answer
  (never a code change, never a keyword-chosen role), so an install with no
  provider degrades to answering questions instead of misrouting work.
- Owner-approved labels (2026-11-25): typo → backend-development **only for
  `.md`/`.txt`/plain data files**; verify → research + browser-testing, with a
  test proving the forced plan has no write node; design → research **only for
  the "show options" phase** — if a design task applies artifacts to the repo,
  this label is invalid and the case must be relabelled. Since plan 019 these
  labels describe the model's choice, not the deterministic layer's.
