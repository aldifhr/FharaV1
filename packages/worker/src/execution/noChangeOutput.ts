/**
 * The executor's answer for a subtask that staged no file change.
 *
 * One constant so the runner can recognise it instead of copying the string:
 * a fix a stage loop spawned (review / verification / QA) that answers this
 * changed nothing, so the stage card reports the round and the thread is not
 * given another identical paragraph per attempt.
 */
export const NO_CHANGE_OUTPUT = "No file changes needed for this task.";
