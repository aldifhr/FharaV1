
/**
 * The word for one "needs you" item kind. The kinds are the shell's
 * (`apps/api/functions/shell.ts` NeedsYouKind), shared by the Overview, the
 * sidebar bell and anything else listing what waits on the user.
 */
export const NEEDS_YOU_KIND_LABEL: Record<string, string> = {
  push: "Push",
  changes: "Changes",
  command: "Command",
  merge: "Merge",
  question: "Question",
  review: "Review",
  pr: "Pull request",
  options: "Options",
};
