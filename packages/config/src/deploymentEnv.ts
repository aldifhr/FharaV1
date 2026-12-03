/**
 * The vars `node scripts/env.mjs sync` (scripts/env.mjs DEPLOYMENT_KEYS, through
 * the manifest) sets on the Convex deployment from the root `.env`, since
 * Convex functions cannot read env files.
 * B4 (D9) added the seven deployment-read vars that setting in .env used to
 * leave without effect (from FHARA_WORKTREE_RETENTION_HOURS on).
 * DEPLOYMENT_ENV_NOT_SET lists every other var the deployment reads, with the reason.
 */
export const DEPLOYMENT_ENV_KEYS = [
  "FHARA_SERVICE_TOKEN",
  "PROVIDER_ENCRYPTION_KEY",
  "PROVIDER_ENCRYPTION_KEY_OLD",
  "GITHUB_WEBHOOK_SECRET",
  "APP_ORIGIN",
  "MOAGENT_WEEKLY_TOKEN_BUDGET",
  "FHARA_PR_FIX_MAX_ATTEMPTS",
  // B4
  "FHARA_WORKTREE_RETENTION_HOURS",
  "FHARA_SNAPSHOT_RETENTION_DAYS",
  "CHAT_REPLY_STALE_MS",
  "CHAT_LLM_IDLE_TIMEOUT_MS",
  "CHAT_LLM_STREAM_MAX_MS",
  "TASK_WATCHDOG_STUCK_MS",
  "CONTEXT_SNAPSHOTS",
  "FHARA_GIT_AUTHOR_NAME",
  "FHARA_GIT_AUTHOR_EMAIL",
  // L4: the per-role model override, read by chat and the Reviewer as well as the worker.
  "FHARA_LLM_ROLE_OVERRIDE",
] as const;

/** Deployment-read vars deliberately left out of the sync, each with its reason. */
export const DEPLOYMENT_ENV_NOT_SET: Readonly<Record<string, string>> = {
  FHARA_AUTO_MERGE_MAX_LINES: "a Settings knob read by the deployment; the stored value is the normal path",
  FHARA_AUTO_MERGE_SENSITIVE: "a Settings knob read by the deployment; the stored value is the normal path",
  FHARA_AUTO_MERGE_METHOD: "a Settings knob read by the deployment; the stored value is the normal path",
  FHARA_CHILD_ENV_PASSTHROUGH: "names worker-machine vars; a Convex node action has its own env",
  WORKSPACE_ROOT: "a path on the worker machine; the worker sends its absolute root with each backend call that needs it",
  CONVEX_URL: "written by `npx convex dev` into .env.local; the deployment is reached by it, it does not read it",
  CONVEX_SITE_URL: "written by `npx convex dev` into .env.local; the deployment derives it itself",
  FHARA_FIXTURES: "dev-only opt-in for fixtures:seed / fixtures:wipe on a non-local deployment; set it by hand with npx convex env set",
};
