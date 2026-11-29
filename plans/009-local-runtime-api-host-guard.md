# Plan 009: Host and origin guard for the local runtime API

> Instructions for the implementer: run each step, run the check, confirm the
> expected result. On a STOP condition, stop and report. Do not guess. When
> done, set this plan's state in `plans/README.md`.

## Status

- Priority: P0
- Size: M
- Risk: MEDIUM (it changes what the backend accepts; the worker and the dev
  server must both keep working)
- Dependencies: none
- Planned at: commit `863fb9b`, 2026-11-28

## State

Step 1 and the Host/write half of step 2 are implemented: the rule lives in
`packages/runtime/src/http/hostGuard.ts` (pure, no regex, unit-tested in
`packages/runtime/tests/hostGuard.test.ts`) and runs before any dispatch in
`packages/runtime/src/server.ts`. `apps/web/lib/requestGuard.ts` stays the
guard for the `/api/*` handlers; the two must be kept in step.

Still open, deliberately: the `/local/storage/*` service-token requirement
(who fetches those URLs has to be confirmed against a running stack first) and
step 3, the per-process UI secret, which needs the developer's decision.

## Why this is needed

The web UI's `/api/*` routes are protected against DNS rebinding and cross-site
writes by `apps/web/lib/requestGuard.ts`. The backend that actually holds the
data — `packages/runtime/src/server.ts`, on `127.0.0.1:8787` — has none of those
checks, and it answers every response with `access-control-allow-origin: *`. The
worker token gate covers three path prefixes only; everything else that is a
public `query` / `mutation` / `action` runs for whoever asks. That includes
`approvals.approve`, which is the human approval gate itself.

So a page the user merely visits can read their tasks, projects and
conversations, and can approve a pending `git_push` / `apply_changes` /
`run_command` approval without them.

## Target behaviour

| Request | Today | After |
| --- | --- | --- |
| `Host` not in the allowlist (rebinding, `evil.example:8787`) | dispatched | `403`, nothing runs |
| Cross-origin `POST /local/mutation` from a page the user visits | dispatched | `403` |
| `/local/query|mutation|action` from the UI (`127.0.0.1:3000`, proxied) | works | works |
| Worker calls carrying `workerToken` | works | works |
| `/local/storage/*` without the service token | works | `401` |

## Current state

- `packages/runtime/src/server.ts:47-49` — every response carries
  `access-control-allow-origin: *`, `allow-headers: content-type`,
  `allow-methods: GET,POST,OPTIONS`. A cross-origin JSON `POST` therefore
  preflights clean and its response is readable.
- `packages/runtime/src/server.ts:130` — binds `LOCAL_BACKEND_HOST`, default
  `127.0.0.1`. Loopback is the only present defence.
- `packages/runtime/src/server.ts:108-115` — the service token is required only
  when the function path starts with `worker:`, `skillLibrary:` or
  `systemLines:`.
- `packages/runtime/src/server.ts:116-120` — every other path runs if
  `isPublicEndpoint` matches its kind (`packages/runtime/src/runtime/registry.ts:42-44`).
- `packages/runtime/src/server.ts:87-95` — `/local/storage/upload` (POST) and
  `/local/storage/:id` (GET) take no token at all.
- `apps/api/functions/approvals.ts:49-91` — `approve` is a public `mutation`; its
  guard is `assertProjectAccess` (`apps/api/functions/lib/authz.ts:128-141`),
  which enforces only when the project carries `ownerId`. Local single-user
  projects carry none, so it returns the project.
- `apps/api/functions/approvals.ts:16-31` — `listPendingAll` is a public `query`
  that returns each pending row **with its `fingerprint`** (line 28). `approve`
  accepts that fingerprint as optional `shownArgs` (`approvals.ts:14`), so a
  caller can satisfy the shown-content check with a value it just read.
- `apps/web/lib/requestGuard.ts` — `checkApiRequest` (host allowlist +
  same-origin writes) exists and is correct, but is wired only into the web
  routes, through `apps/web/lib/apiGuard.ts:9`.
- `apps/web/lib/requestGuard.ts:1-22` — the docstring states the threat model
  this plan applies to the backend: DNS rebinding and cross-site writes.
- `apps/web/vite.config.mts:18,21-23` — the UI dev server binds `127.0.0.1` and
  proxies `/api` to `127.0.0.1:8787`; the proxy keeps the browser's `Host`
  (`localhost:3000` / `127.0.0.1:3000`) unless `changeOrigin` is set.
- `packages/runtime/src/clients/browser.ts:9-12` — the UI client posts
  `{ path, args }` with no credential of any kind.

## Decisions that must not change during execution

- The worker keeps authenticating with `FHARA_SERVICE_TOKEN`; do not add a
  second token scheme for it.
- The UI keeps using the plain `/api` proxy; it must not have to learn a secret.
  If a per-process UI secret is chosen (see Step 3, optional), the web server
  holds it and injects it server-side, never the browser bundle.
- Public `query`/`mutation`/`action` kinds stay public to the UI: they are the
  app's data path. This plan hardens *who may reach the listener*, not the
  kind split.
- No schema change, no new table, no new event sink.

## Steps

### Step 1: A pure host/origin check both servers can share

Move the decision, not the file: `apps/web/lib/requestGuard.ts` is already pure
(no framework imports) and unit-tested (`apps/web/tests/unit/requestGuard.test.mjs`).
Add a host-only variant for the backend, or lift the pure functions into
`packages/config/src` and have both surfaces import it, so the backend does not
have to reach into `apps/web`.

Rules to keep exactly as they are today:

- Loopback hostnames always allowed: `localhost`, `127.0.0.1`, `::1`, `[::1]`,
  any port.
- `FHARA_ALLOWED_HOSTS` extends the list (comma-separated, `host` or `host:port`).
- Writes require a same-origin `Origin`, or no `Origin` plus
  `sec-fetch-site` that is absent / `same-origin` / `none`.
- A missing or unparsable `Host` is refused.

**Check**: `node --test apps/web/tests/unit/requestGuard.test.mjs` → still green,
and the new cases below fail before the backend is wired and pass after.

### Step 2: Enforce it in the backend listener

In `packages/runtime/src/server.ts`, before `handleWebApiRoute` and before any
dispatch (the listener body at `server.ts:62-128`): refuse with `403` when the
Host check fails; refuse a mutating method when the origin check fails. Keep the
`OPTIONS` reply, but only for an allowed Host.

Then require `FHARA_SERVICE_TOKEN` on `/local/storage/*` (`server.ts:87-95`),
the same way the `worker:` paths already do.

**Check**, with the backend running (`pnpm dev:api`):

```
curl -s -o /dev/null -w '%{http_code}\n' -X POST \
  -H 'Host: evil.example:8787' -H 'content-type: application/json' \
  -d '{"path":"approvals:listPendingAll","args":{}}' \
  http://127.0.0.1:8787/local/query
```
→ `403` (today: `200`).

```
curl -s -o /dev/null -w '%{http_code}\n' -X POST \
  -H 'Host: 127.0.0.1:8787' -H 'Origin: https://evil.example' \
  -H 'content-type: application/json' \
  -d '{"path":"approvals:listPendingAll","args":{}}' \
  http://127.0.0.1:8787/local/query
```
→ `403` for a mutation; a `query` GET-style read from no origin stays `200`.

Then the app still works: open the UI, load a project, create a task, and let
the worker claim it (`pnpm dev`).

### Step 3 (optional, decide before implementing): a per-process UI secret

A Host check stops rebinding and cross-site writes, not a same-machine process,
and not a page served from the same origin. If the threat model includes other
local processes, generate a secret at backend start, hand it to the web server
out of band (env or a 0600 file in the state dir), and have the web server
attach it when it proxies. Do **not** ship it to the browser bundle.

**Decision needed from the developer** before choosing this step. Step 1 + 2
alone close the browser-driven path.

### Step 4: Update the docs that describe the boundary

- `apps/web/lib/requestGuard.ts` header comment: it now guards both listeners.
- `apps/web/AGENTS.md` "Client/worker boundaries": say the backend listener is
  guarded too, not just `app/api/*`.
- `README.md` "Setup": one line that `FHARA_ALLOWED_HOSTS` is what a LAN or
  tailnet deployment must set for the backend as well.

## Test plan

Invariants to protect, one test each:

- A disallowed `Host` on `/local/query` is refused and no executor call happens
  (spy on `LocalExecutor.execute`).
- A mutation with a cross-site `Origin` is refused; the same mutation with the
  UI's origin succeeds.
- `/local/storage/upload` without the service token is refused; with it,
  succeeds.
- The three `worker:`-prefixed paths behave exactly as before (no regression).
- Negative case to keep alive: `approvals.approve` still requires the
  fingerprint when one was shown.

`packages/runtime/tests/` already holds `db` / `executor` / `queryBuilder`
suites; add the listener cases there rather than in the worker suite.

## Completion criteria

- [ ] `curl` with `Host: evil.example:8787` returns `403` on both `query` and `mutation`.
- [ ] `curl` with a cross-site `Origin` returns `403` on a mutation, `200` on a query.
- [ ] `/local/storage/upload` returns `401` without `FHARA_SERVICE_TOKEN`.
- [ ] `pnpm --filter @fhara/runtime test` green, with the new cases.
- [ ] `pnpm dev` starts, the UI loads a project, and the worker claims and
      finishes a task.
- [ ] `pnpm --filter @fhara/worker test` green (the worker's own suites).
- [ ] `plans/README.md` state updated.

## STOP conditions

- The dev-server proxy turns out to rewrite `Host` in a way that cannot be
  allowlisted cleanly (check `vite.config.mts` before assuming).
- A worker path turns out to call the backend without `FHARA_SERVICE_TOKEN`.
- Any change would let the browser learn `FHARA_SERVICE_TOKEN` or
  `PROVIDER_ENCRYPTION_KEY`.
- A check fails twice after a reasonable fix.
