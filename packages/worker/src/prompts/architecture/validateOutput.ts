import type { ZodType } from "zod";
import {
  ctoClassificationSchema,
  leadPlanSchema,
  qaReportSchema,
  specialistReportSchema,
  type CtoClassificationOutput,
  type LeadPlanOutput,
  type QaReportOutput,
  type SpecialistReportOutput,
} from "./outputSchemas";

export const ARCHITECTURE_OUTPUT_KINDS = ["ctoClassification", "leadPlan", "specialistReport", "qaReport"] as const;
export type ArchitectureOutputKind = (typeof ARCHITECTURE_OUTPUT_KINDS)[number];

const SCHEMAS: Record<ArchitectureOutputKind, ZodType> = {
  ctoClassification: ctoClassificationSchema,
  leadPlan: leadPlanSchema,
  specialistReport: specialistReportSchema,
  qaReport: qaReportSchema,
};

interface ArchitectureOutputs {
  ctoClassification: CtoClassificationOutput;
  leadPlan: LeadPlanOutput;
  specialistReport: SpecialistReportOutput;
  qaReport: QaReportOutput;
}
export type ArchitectureOutput<T extends ArchitectureOutputKind> = ArchitectureOutputs[T];

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

/** Fail-closed validation of a documented architecture output. */
export function parseArchitectureOutput<T extends ArchitectureOutputKind>(
  kind: T,
  raw: unknown
): ParseResult<ArchitectureOutput<T>> {
  const result = SCHEMAS[kind].safeParse(raw);
  return result.success
    ? { ok: true, value: result.data as ArchitectureOutput<T> }
    : { ok: false, error: result.error.message };
}

/**
 * Extract and validate the JSON object in an LLM reply. Literal string
 * operations only; a malformed or missing object is a denial, never a guess.
 */
export function parseArchitectureJson<T extends ArchitectureOutputKind>(
  kind: T,
  text: string
): ParseResult<ArchitectureOutput<T>> {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return { ok: false, error: "No JSON object in reply" };
  let value: unknown;
  try {
    value = JSON.parse(text.slice(start, end + 1));
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
  return parseArchitectureOutput(kind, value);
}
