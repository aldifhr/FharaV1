# Plan 023: The user approves a command, not a fixed argv list

> Instructions for the implementer: run each step, run the check, confirm the
> expected result. On a STOP condition, stop and report. Do not guess. When
> done, set this plan's state in `plans/README.md`.

## Status

- Priority: P0
- Size: M
- Risk: MEDIUM (it widens what may run from "auto-approved argv" to "argv the
  user approved", so every path must fail closed without an approval row)
- Dependencies: 007, 019, 021
- Planned at: working tree on top of commit `0dde373`, 2026-11-29

## Why this is needed

The user's complaint: a chat ask like "install Next.js" or "install Rust" never
runs. It fails as if Fhara could not do it, while t3code and Orca do the same
ask by letting the agent propose any command and letting the user approve it.

The cause is a hard deny that sits *before* the approval gate:

- `packages/worker/src/utils/commandAllowlist.ts:11` — an exact-argv list:
  `npm run test|build|typecheck`, `npx tsc --noEmit`, four `git` reads,
  `node --version`. `npm install`, `npx create-next-app`, `cargo`, `rustup`,
  `brew`, `pnpm add` are not on it.
- `packages/worker/src/execution/agentExecutor.ts:2526` — a shell subtask whose
  argv is not on that list fails outright, before
  `input.requestCommandApproval` is ever called.
- `packages/worker/src/tools/runCommand.ts:66` and
  `packages/worker/src/tools/runPty.ts:175` — the same check again at the
  execution edge, so even an approved rerun would be refused.
- `packages/worker/src/prompts/shell.ts:32` — the prompt tells the shell agent
  to *refuse* when no allowlisted command fits ("do NOT invent argv … the
  orchestrator will replan"), so the model does not even propose the install.

Everything needed to ask the user already exists and is stricter than a list:
`apps/api/functions/lib/commandRules.ts:118` classifies dangerous commands
(`sudo`, a pipe into a shell, `sh -c`, shell control characters, `rm -rf`,
recursive `chmod`, `git push`, `git reset --hard`, `git clean`, forced
operations, `gh pr merge`, a path outside the workspace) and never offers
"Always allow" for them; `commandApprovalPolicy` at `commandRules.ts:194` decides
auto vs ask per permission mode; plan 041's exact-argv entry
(`commandRules.ts:169`) can remember one literal command; and
`services/runner/commandApproval.ts:20` already states the intended order — the
allowlist is a deny *before* the approval, and asking happens for everything
else.

## Target behaviour

| Ask in chat | Before | After |
| --- | --- | --- |
| "install nextjs" | shell agent refuses, subtask fails | proposes `npx create-next-app@latest .`, the user approves that exact argv, it runs |
| "install rust" | refused | proposes `curl https://sh.rustup.rs -sSf` → refused as a pipe into a shell, or the user approves `sh` … no: the installer is dangerous, so it always asks and never remembers; a plain `brew install rustup` is approvable |
| "run the tests" | auto-approved (`npm run test`) | unchanged: auto-approved, no card |
| "cat .env" | shell guard refuses | unchanged: the L2 guard (`utils/shellGuard.ts`) refuses before any approval |
| "rm -rf /" | refused (not allowlisted) | asks, never offers "Always allow", and its reason names the danger |

## Current state

- `packages/worker/src/utils/commandAllowlist.ts:11` — `ALLOWED_ARGV`.
- `packages/worker/src/tools/runCommand.ts:66` — `if (!isCommandAllowed(...)) throw`.
- `packages/worker/src/tools/runPty.ts:175` — the same check for the PTY path.
- `packages/worker/src/execution/shellRun.ts:45` — `isInteractiveCommand`
  picks PTY vs exec; both paths re-check the allowlist.
- `packages/worker/src/execution/agentExecutor.ts:2526` (deny),
  `:2547` (approval wait), `:2570` (`runSandboxedShell`).
- `packages/worker/src/prompts/shell.ts:20` — the instruction that forbids
  proposing anything else.
- `apps/api/functions/lib/commandRules.ts:8` — the header naming the allowlist
  as a hard deny.

## Decisions that must not change during execution

- The exact-argv allowlist stays, and becomes the **auto-approve** list. It is
  never matched by prefix or substring; a non-allowlisted argv needs an
  approval row for that exact argv.
- No approval channel (a legacy caller, a test) → a non-allowlisted argv is a
  hard deny. Fail closed.
- The L2 shell guard (`utils/shellGuard.ts`) keeps refusing env dumps, secret
  exports and credential-file reads before any approval, in every mode.
- `dangerousCommandReason` keeps its list and keeps denying the "Always allow"
  option for those commands.
- The role's shell permission (`utils/rolePolicy.ts` `shellDenial`) still runs
  before the approval.
- No free-form shell string anywhere: `runCommand`/`runPty` take argv arrays and
  pass them to `execFile`/`spawn` without a shell (except the documented Windows
  `npm`/`npx` shim).
- The approval wait stays in-process, with the lease kept
  (`commandApproval.ts:20`).

## Steps

### Step 1: Split "auto-approved" from "may run"

`utils/commandAllowlist.ts` documents the new meaning and gains
`needsCommandApproval(command, args)`. `tools/runCommand.ts` and
`tools/runPty.ts` take `approved?: boolean` and refuse a non-allowlisted argv
only when it is absent.

**Check**: `npx vitest run tests/runCommand.test.ts` → the allowlist cases pass,
the new deny case throws `not allowlisted and not approved`.

### Step 2: Thread the approval through the shell path

`execution/shellRun.ts` passes `approved` into both `runPty` and `runCommand`;
`runSandboxedShell` keeps it for the approved unconfined rerun.

**Check**: `npx vitest run tests/runPty.test.ts tests/runPtyHistory.test.ts` →
unchanged, because those call the tools without `approved`.

### Step 3: The executor asks instead of denying

`execution/agentExecutor.ts` replaces the early deny with: no auto-approve and
no approval channel → hard deny; otherwise the existing approval wait decides,
and its `allowed` result becomes `approved`.

**Check**: `npx vitest run tests/shellCommand.test.ts` → the new test shows a
denied `npm install` ending as a declined subtask (not a "not allowlisted"
failure).

### Step 4: The shell agent may propose the command the task needs

`prompts/shell.ts` stops telling the model to refuse when nothing is
allowlisted, says installs are approved by the user, keeps the JSON contract and
keeps the two safety rules (no shell metacharacters, no secret dumps).

**Check**: `npx vitest run tests/shellCommand.test.ts` → the prompt still lists
every allowlisted line and still states the JSON and refusal shapes.

### Step 5: Record the invariant

`AGENTS.md` non-negotiable 4, `apps/api/functions/lib/commandRules.ts:7` and
`packages/worker/AGENTS.md` say "auto-approve list + approval row" instead of
"hard deny".

## Test plan

- `runCommand` refuses a non-allowlisted argv without `approved` (negative).
- `runCommand` runs an approved argv past the allowlist check (positive, using
  `git --version`, which is not on the list).
- `needsCommandApproval` is false exactly for the allowlist entries.
- The shell executor: an argv outside the list with an approval channel ends as
  a declined subtask, and its error never says "not allowlisted".
- Every existing allowlist test stays green: no prefix bypass, no control
  characters, `npm run deploy` still refused without an approval.

## Completion criteria

- [ ] `npx vitest run tests/runCommand.test.ts tests/shellCommand.test.ts` green.
- [ ] `npx vitest run tests/runPty.test.ts tests/runPtyHistory.test.ts tests/l2SecretGuard.test.ts` green.
- [ ] `npm run --workspace=@fhara/worker typecheck` clean.
- [ ] `grep -rn "not allowlisted" packages/worker/src` shows only the
      fail-closed messages.
- [ ] `AGENTS.md`, `apps/api/functions/lib/commandRules.ts` and
      `packages/worker/AGENTS.md` agree on the new order.

## STOP conditions

- A schema change turns out to be needed for the approval row (it should not:
  plan 041's `always_exact` already stores a literal argv).
- The backend re-check for an automatic approval cannot see the argv.
- Any path would run a non-allowlisted argv without a recorded approval row.
