/**
 * Where QA's rows read in a task's thread.
 *
 * The worker runs QA after every implementation subtask (`execute/order.ts`:
 * implement → review → verify → QA), but the thread is chronological, so a QA run
 * that landed between two Frontend turns sat between them. The thread reads by
 * stage instead: QA's rows come after the implementation's, keeping their own
 * order, and each row's speaker is recomputed so a moved run still starts with
 * its name.
 *
 * Pure: unit tested in tests/unit/threadStageOrder.test.mjs.
 */

export interface StageRow {
  /** Who said it: "user", or `agent:<id>`. */
  speaker: string;
  /** A QA row (the agent's role is qa). */
  qa: boolean;
  /** Whether the row starts a run of its speaker. */
  showSpeaker: boolean;
}

export function qaRowsLast<T extends StageRow>(rows: readonly T[]): T[] {
  const ordered = [...rows.filter((row) => !row.qa), ...rows.filter((row) => row.qa)];
  let previous: string | null = null;
  return ordered.map((row) => {
    const showSpeaker = row.speaker !== previous;
    previous = row.speaker;
    return showSpeaker === row.showSpeaker ? row : { ...row, showSpeaker };
  });
}
