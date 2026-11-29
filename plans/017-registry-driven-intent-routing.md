# Plan 017: Keyword routing is the default intent and capability decision

> Instructions for the implementer: run each step, run the check, confirm the
> expected result. On a STOP condition, stop and report. Do not guess. When
> done, set this plan's state in `plans/README.md`.

## Status

- Priority: P1
- Size: L
- Risk: MEDIUM (this decides which agent runs a task; misrouting is silent)
- Dependencies: 007 (CTO as the single planning authority), 002
- Planned at: commit `0dde373`, 2026-11-29
- **DONE 2026-11-29**, implemented by
  [plan 019](019-registry-driven-role-assignment.md): the keyword capability
  tables are gone, the flag defaults on, the registry is the closed list the
  model chooses from, and the decision is recorded. Two notes:
  - the kind patterns (`CHANGE_VERB`, `QUESTION`, `BUG_*`, `CODE_FILE`,
    `PLAIN_DATA_FILE`, `CONCERN_CATEGORIES`) stay: they decide the task KIND
    and its concerns (a safety signal and a planning size hint), never a role.
    The repository's "No regex" rule is still violated by them; removing them
    needs a parser, which is a separate plan.
  - `ONLY_MENTIONED` route selection and the chat-side intent classifier
    (`apps/api/functions/lib/chat/intent.ts`) are a second surface and are
    not covered by this plan.

## Why this is needed

`AGENTS.md` states two rules for this repository:

- **No regex.** "Do not use regular expressions in code, scripts, or config."
- **No hardcoded routing** (`## STRICT ARCHITECTURAL CONSTRAINTS`): a regex to
  detect intent or role, a hardcoded keyword-to-role map, or conditional
  routing by role name is forbidden; role resolution must come from an LLM that
  understands the request with the agent registry as its context.

The default worker path breaks both. `classifyCommand` decides the task kind
and the capabilities — that is, which agents are eligible to run the work —
by matching keyword tables against the request text, and the LLM semantic
classifier that would replace it is opt-in and off by default.

So on a stock install, "the sidebar table overflows on a 13-inch screen" and
"kenapa query ini lambat?" are routed to whoever the keyword tables point at,
and adding a role to the registry does not teach the router anything.

## Target behaviour

| Situation | Today | After |
| --- | --- | --- |
| A new capability/role is added to the registry | the keyword tables must be edited by hand | the router reads the registry and names the role by understanding the request |
| A request whose words match another role ("perbaiki tampilan query") | keyword tables decide, first match wins | the model decides with the role descriptions in context |
| Two independent domains in one request | keyword match decides single vs multi | the model lists the concerns, the validator bounds them |
| Ambiguous/unknown phrasing | falls back to a keyword default | fails closed to a read-only answer with a recorded reason |

## Current state

- `packages/worker/src/orchestrator/classifier.ts:24-31` — `FRONTEND`,
  `DESIGN`, `BACKEND`, `DEVOPS` regex tables: capability names are produced
  from keywords. Also `TESTING:59`, `SECURITY:60`, and the `RISKY:304` table.
- `packages/worker/src/orchestrator/classifier.ts:313` — `classifyCommand`
  returns `suggestedCapabilities` built from those tables; every consumer below
  treats that list as the routing decision.
- `packages/worker/src/orchestrator/delegation.ts:87` —
  `routePrimaryAgent` takes `classification.suggestedCapabilities[0]` as the
  primary capability, so the keyword tables pick the primary agent.
- `packages/worker/src/orchestrator/planner.ts:835` — a plan node with no
  capability of its own gets `classification.suggestedCapabilities[0] ?? FRONTEND`,
  so the same keyword match decides who executes the node.
- `packages/config/src/schema/policy.ts:195` —
  `ORCHESTRATOR_SEMANTIC_CLASSIFIER` defaults to **false**: the LLM
  classifier (`orchestrator/semanticClassifier.ts:98`) never runs on a stock
  install.
- `packages/worker/src/services/taskRunner.ts:244` — the semantic call is gated
  on that same flag (`enabled: deps.policy.semanticClassifier === true`).
- `plans/007-cto-as-orchestrator.md` C4 already records the intent: "CTO
  decision replaces owner choice; classifier may classify intent kind only" —
  today it also decides capabilities.

## Decisions that must not change during execution

- One planning authority (plan 007). The router may propose; the CTO decision and
  the plan stay the authority. This plan does not add a second planner.
- The registry stays the source of truth for roles and capabilities. No new
  hardcoded role list may appear anywhere in the routing path.
- A read-only fallback stays for a failed or unavailable model call: an
  uncertain classification must never become a code change.
- The allowlist check for `command` tasks (`classifier.ts` argv allowlist) is a
  security gate, not routing: keep it exactly as strict, whatever produces the
  kind.
- The budget gate runs before the classifier's LLM call like every other call.

## Steps

### Step 1: Make the capability list come from the registry, not the tables

Invert the dependency: the semantic classifier receives the enabled agents and
their capabilities (already available as `AgentDefinition[]`) and must choose
from that closed list. The keyword tables stay only as the fast path for
unambiguous shapes (a greeting, an allowlisted command line) and as the
read-only fallback when the model is unavailable.

**Check**: `npx vitest run tests/classifier.test.ts tests/eval/semanticClassifier.test.ts`
→ the semantic cases name a capability that exists in the fixture registry, and
no case depends on a keyword table for a capability.

### Step 2: Turn the semantic classifier on by default

Flip `ORCHESTRATOR_SEMANTIC_CLASSIFIER` to `true` in
`packages/config/src/schema/policy.ts`, and update the parity suites that pin
the default (`tests/config/defaultsParity.test.ts`, `knobsParity.test.ts`,
`runtimeParity.test.ts`).

**Check**: `npx vitest run tests/config` → green; the flag's documented
default matches the schema.

### Step 3: Record the decision and its reason

Log the requested intent, the capability chosen, the registry entry it matched
and the status (accepted / refused / fallback) through the existing
`taskEvents` sink — the same event the CTO decision already uses. No new
tracing system.

**Check**: a task run shows one classification event with the registry entry and
the reason; `tests/traceCanary.test.ts` still passes.

### Step 4: Delete the keyword capability tables

Once nothing reads them, remove `FRONTEND`/`DESIGN`/`BACKEND`/`DEVOPS` and the
`RISKY` table from `classifier.ts` (`knip` flags what is left unused).

**Check**: `npx knip` reports no unused export; worker typecheck passes.

## Test plan

- A request naming a capability that only the registry knows ("write the
  migration for the billing tables") routes to the role that declares it.
- Negative: a request that matches a keyword table but belongs to another role
  ("perbaiki tampilan query database") is not routed by the first match.
- Negative: model unavailable → read-only fallback with a recorded reason, never
  a code change and never a wrong-role assignment.
- Boundary: two domains in one request → multi, concerns bounded and each mapped
  to a registry capability.

## Completion criteria

- [ ] No regex decides a role or a capability in the worker routing path.
- [ ] Adding a capability to the registry changes routing with no code edit.
- [ ] Classification is recorded in `taskEvents` with its reason.
- [ ] Worker typecheck, `tests/classifier*`, `tests/eval/*`, `tests/config/*` green.
- [ ] `plans/README.md` state updated.

## STOP conditions

- The read-only fallback cannot be kept when the flag defaults to on.
- A non-negotiable rule in `AGENTS.md` must change.
- A check fails twice after a reasonable fix.
- Per-task LLM cost grows beyond the budget policy's allowance.
