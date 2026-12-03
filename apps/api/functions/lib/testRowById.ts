import type { GenericMutationCtx } from "convex/server";
import type { DataModel, Doc, Id, TableNames } from "../_generated/dataModel";

/**
 * `ctx.db.get(id)` reads every table's document as a union because the id's
 * table is not narrowed inside `convexTest`'s `run` context. The runtime is
 * right (an Id knows its table); this pins the type the caller already knows.
 */
export function rowById<T extends TableNames>(
  ctx: GenericMutationCtx<DataModel>,
  id: Id<T>,
): Promise<Doc<T> | null> {
  return ctx.db.get(id) as Promise<Doc<T> | null>;
}
