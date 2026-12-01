# Temporary global role-capability diagnostic

State: planned

## Context

A LandingPage implementation request was sent as ordinary Project Chat. The
chat responder used the intentionally read-only repository tools and could not
edit files. The user then requested a temporary global diagnostic in which all
worker roles can serve all registered capabilities and use the worker tools
needed for implementation, to distinguish orchestration/routing failures from
role capability or permission failures.

This override affects worker tasks only. Project Chat remains read-only; a code
change must still be started through `/task` or the Create task action.

## Decision

Implement a temporary, opt-in diagnostic override for worker role capability
and tool-permission checks. It is disabled by default and enabled only when
explicitly requested for a local diagnostic run. Do not rewrite stored role
records or remove their normal capabilities and permissions.

The override must not bypass workspace sandboxing, exact-argv approval,
`apply_changes` approval, budget checks, cancellation/deadlines, terminal-task
guards, or push/PR approval. It must not grant push or merge capability.

## Scope

- Inspect the worker capability router and every worker tool authorization
  boundary to identify the narrowest shared override point.
- Add the opt-in worker diagnostic path and focused tests proving it broadens
  role eligibility only while enabled, while safety guards remain enforced.
- Keep Project Chat's read-only tool contract unchanged.
- Do not change the LandingPage repository, `.env`, or any deployment.

## Validation

- Run focused capability and permission tests plus worker typecheck.
- Verify the default path preserves role-specific restrictions.
- Verify the diagnostic path permits cross-role worker capabilities while
  retaining sandbox, budget, approval, cancellation, and lifecycle gates.
- A real Project Chat task run is separate smoke validation and requires the
  paired browser plus `/task`; do not use a plain chat reply as evidence of
  worker write permissions.
