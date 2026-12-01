# Blind Adversarial Verification

`prove.py` checks lines that exist in your diff. It cannot catch a missing authority check, a missing idempotency conflict guard, or an unimplemented lifecycle rule because missing checks have no code lines to mutate.

For high-risk changes (money, auth, state machines, Solana or on-chain programs, public SDK contracts), run one **blind adversarial verifier** pass in a separate fresh subagent.

## Rules

1. **Stay strictly blind to the implementation.**
   - Pass ONLY the spec, acceptance criteria, invariants, and public interfaces from `--base` (via `git show <base>:<path>` or a temporary read-only view of base).
   - Never pass the implementation diff, new production files, or the implementer's unit tests. Reading the code anchors the model to buggy behavior.
2. **Write adversarial and stateful property tests.**
   - **Reference-model stateful property test**: write a tiny in-memory reference model of the spec, run multiple fixed random seeds of 150 to 250 mixed operations (valid calls, exact boundaries, duplicate keys, conflicting keys, wrong authorities, unknown IDs, out-of-order terminal transitions), and assert every invariant plus exact state equality on failure (no partial mutation on error) after every step. Use Hypothesis (Python), `fast-check` (TypeScript), or `proptest` (Rust) if installed; otherwise use a deterministic seeded `random` loop with standard-library tests.
   - **Targeted hostile cases**: exact boundary values (`balance == amount`), wrong signers or owners, conflicting idempotency replays, terminal-state re-entry (for example cancel after commit), and lifecycle violations (for example undelegate while locks are pending).
3. **Run the blind test file against the branch.**
   - Do not let the blind verifier edit production code.
   - When a blind test fails, fix the production bug rather than weakening a valid spec test. Only adjust a test if the spec itself was ambiguous, and record the spec clarification.

## Blind subagent prompt template

```text
You are a blind adversarial verifier. Do not read or inspect the new implementation diff.

Read only:
- The specification and invariants below
- The pre-change public interface at <base-interface-paths-or-snippet>

Write a standalone test file at <target-test-path> that tries to break a sloppy implementation of this contract:
1. A deterministic seeded randomized stateful property test (multiple seeds, >=150 steps each) comparing the implementation against a simple reference model and asserting every invariant after every step, including zero state mutation on rejected calls.
2. Targeted hostile tests for exact boundaries, wrong authorities, conflicting idempotency replays, terminal-state re-entry, and invalid lifecycle sequences.

Do not edit any production files. Return the test path and the command to run it.
```
