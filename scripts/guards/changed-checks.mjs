// Which checks a set of changed paths needs. Pure: no filesystem, no spawning,
// so `scripts/check-changed.test.mjs` can pin the selection.
//
// The shape is adapted from Orca's `check:changed` gate
// (https://github.com/stablyai/orca): one command selects the narrowest checks
// for the changed paths and prints only failures. No code copied.

/** Every check the gate can run, with the command it runs and why it was selected. */
export const CHECKS = {
  guards: {
    label: "guards",
    command: ["pnpm", "run", "check:guards"],
    why: "budget, import cycles, module naming, test hygiene (whole tree)",
  },
  lint: {
    label: "lint",
    command: ["pnpm", "run", "lint:check"],
    why: "oxlint ratchet; new diagnostics fail, the baseline may only shrink",
  },
  knip: {
    label: "knip",
    command: ["pnpm", "run", "knip"],
    why: "a module or a dependency moved",
  },
  typecheckAll: {
    label: "typecheck all",
    command: ["pnpm", "-r", "run", "typecheck"],
    why: "a shared contract changed",
  },
  apiTypecheck: {
    label: "api typecheck",
    command: ["pnpm", "--filter", "@fhara/api", "run", "typecheck"],
    why: "apps/api changed",
  },
  workerTypecheck: {
    label: "worker typecheck",
    command: ["pnpm", "--filter", "@fhara/worker", "run", "typecheck"],
    why: "packages/worker changed",
  },
  webTypecheck: {
    label: "web typecheck",
    command: ["pnpm", "--filter", "@fhara/web", "run", "typecheck"],
    why: "apps/web changed",
  },
  apiTest: {
    label: "api tests",
    command: ["pnpm", "--filter", "@fhara/api", "run", "test"],
    why: "apps/api changed",
  },
  workerTest: {
    label: "worker tests",
    command: ["pnpm", "--filter", "@fhara/worker", "run", "test"],
    why: "packages/worker changed",
  },
  webTest: {
    label: "web tests",
    command: ["pnpm", "--filter", "@fhara/web", "run", "test"],
    why: "apps/web changed",
  },
};

/** The order checks run in: cheap tree-wide scans first, suites last. */
export const ORDER = [
  "guards",
  "lint",
  "knip",
  "typecheckAll",
  "apiTypecheck",
  "workerTypecheck",
  "webTypecheck",
  "apiTest",
  "workerTest",
  "webTest",
];

/** Workspaces that every other workspace imports; a change there means one root typecheck. */
const CONTRACT_PREFIXES = [
  "packages/contracts/",
  "packages/shared/",
  "packages/config/",
  "packages/runtime/",
  "packages/provider-",
  "packages/effect-",
];

const TOOLING_PREFIXES = ["scripts/", ".github/"];

const TOOLING_FILES = ["knip.json", "AGENTS.md", "CLAUDE.md", "package.json", "pnpm-lock.yaml", "package-lock.json"];

const SOURCE_SUFFIXES = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];

/** The workspace that owns a repo-relative path. */
export function scopeOf(file) {
  if (file.startsWith("apps/api/")) return "api";
  if (file.startsWith("packages/worker/")) return "worker";
  if (file.startsWith("apps/web/")) return "web";
  if (CONTRACT_PREFIXES.some((prefix) => file.startsWith(prefix))) return "contracts";
  if (TOOLING_PREFIXES.some((prefix) => file.startsWith(prefix)) || TOOLING_FILES.includes(file)) return "tooling";
  return "other";
}

export const isSourceFile = (file) => SOURCE_SUFFIXES.some((suffix) => file.endsWith(suffix));

/** A new or removed module, or a dependency edit, changes what knip can see. */
export function touchesModuleGraph(changes) {
  const structural = [...(changes.added ?? []), ...(changes.removed ?? []), ...(changes.renamed ?? [])];
  if (structural.some(isSourceFile)) return true;
  return (changes.changed ?? []).some(
    (file) => file.endsWith("package.json") || file.endsWith("pnpm-lock.yaml") || file.endsWith("package-lock.json"),
  );
}

/** `git diff --name-status` output → changed, added, removed and renamed paths. */
export function parseNameStatus(output) {
  const changed = [];
  const added = [];
  const removed = [];
  const renamed = [];
  for (const line of output.split("\n")) {
    if (line.length === 0) continue;
    const parts = line.split("\t");
    // A rename or a copy carries two paths: the status, the old path, the new one.
    if (parts.length >= 3) {
      const target = parts[2];
      if (target) {
        changed.push(target);
        renamed.push(target);
      }
      continue;
    }
    const file = parts[1];
    if (!file) continue;
    changed.push(file);
    if (parts[0] === "A") added.push(file);
    else if (parts[0] === "D") removed.push(file);
  }
  return { changed, added, removed, renamed };
}

/** The checks a change set needs, in `ORDER`, with the notes worth printing. */
export function selectChecks(changes) {
  const files = changes.changed ?? [];
  const scopes = new Set(files.map(scopeOf));
  const selected = new Set(["guards", "lint"]);
  const notes = [];

  if (scopes.has("api")) {
    selected.add("apiTypecheck");
    selected.add("apiTest");
  }
  if (scopes.has("worker")) {
    selected.add("workerTypecheck");
    selected.add("workerTest");
  }
  if (scopes.has("web")) {
    selected.add("webTypecheck");
    selected.add("webTest");
  }
  if (scopes.has("contracts")) {
    // Both consumers of a shared contract run before it is handed off.
    selected.add("typecheckAll");
    selected.add("apiTest");
    selected.add("workerTest");
  }
  if (touchesModuleGraph(changes)) selected.add("knip");

  // `pnpm -r` already typechecks every workspace: the narrow ones would repeat it.
  if (selected.has("typecheckAll")) {
    selected.delete("apiTypecheck");
    selected.delete("workerTypecheck");
    selected.delete("webTypecheck");
  }

  if (scopes.has("web")) notes.push("apps/web changed: run `pnpm run build` as well when routing or bundling changed.");
  if (scopes.has("api") || scopes.has("worker")) {
    notes.push("A backend or worker typecheck needs `pnpm run codegen:offline` to have run once.");
  }

  return { checks: ORDER.filter((id) => selected.has(id)), notes };
}
