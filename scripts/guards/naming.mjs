// Module naming ratchet: a file or folder named after nothing concrete.
//
// The rule and the ratchet shape are adapted from Orca's `AGENTS.md`
// ("File and Module Naming", https://github.com/stablyai/orca); no code copied.
//
// A name that says nothing becomes a dumping ground, so a vague segment
// (`utils`, `helpers`, `common`, `misc`) is either a domain module in disguise
// or a file that should be split. The baseline is a ratchet: the vague paths
// this tree already has are recorded so they can only shrink, and a new file
// inside `packages/worker/src/utils/` fails the check.

export const VAGUE_SEGMENTS = new Set([
  "utils",
  "util",
  "utilities",
  "helpers",
  "helper",
  "common",
  "commons",
  "misc",
  "miscellaneous",
  "stuff",
  "shared-stuff",
]);

export const NAMING_HELP =
  "Name a file or folder after what it holds (`boundedTerminalHistory.ts`), not after its shape. " +
  "Move the module under the domain it serves, or split it, instead of adding to a dumping ground.";

/** Repo-relative path split into its segments. */
export const segmentsOf = (file) => file.split("/").filter(Boolean);

/** A segment without its extension: `utils.ts` → `utils`. */
export function stemOf(segment) {
  const dot = segment.indexOf(".");
  return dot === -1 ? segment : segment.slice(0, dot);
}

/** The vague segments of a repo-relative path, in path order: `src/utils/json.ts` → `["utils"]`. */
export function vagueSegments(file) {
  const segments = segmentsOf(file);
  const found = [];
  for (const [index, segment] of segments.entries()) {
    const name = index === segments.length - 1 ? stemOf(segment) : segment;
    if (VAGUE_SEGMENTS.has(name.toLowerCase())) found.push(name);
  }
  return found;
}

/** `{ file: [vague segments] }` for the files that have one. */
export function measureTree(files) {
  const found = {};
  for (const file of files) {
    const vague = vagueSegments(file);
    if (vague.length > 0) found[file] = vague;
  }
  return found;
}

/** Files with a vague name the baseline does not record, and entries that no longer exist. */
export function compareToBaseline(found, recorded) {
  const before = new Set(recorded);
  const after = new Set(Object.keys(found));
  return {
    added: [...after].filter((file) => !before.has(file)).sort(),
    removed: [...before].filter((file) => !after.has(file)).sort(),
  };
}
