import { z } from "zod";

export const ctoClassificationSchema = z.object({
  request_type: z.enum(["conversation", "project_work"]),
  objective: z.string(),
  reasoning_summary: z.string(),
  requires_lead: z.boolean(),
});
export type CtoClassificationOutput = z.infer<typeof ctoClassificationSchema>;

const specialistRoleSchema = z.enum(["frontend", "backend", "designer", "devops", "growth"]);

const leadTaskSchema = z.object({
  task_id: z.string(),
  title: z.string(),
  assigned_role: specialistRoleSchema,
  objective: z.string(),
  description: z.string(),
  scope: z.array(z.string()),
  expected_output: z.array(z.string()),
  dependencies: z.array(z.string()),
  acceptance_criteria: z.array(z.string()),
  testing_requirements: z.array(z.string()),
});

export const leadPlanSchema = z.object({
  status: z.enum(["ready", "needs_clarification", "blocked"]),
  objective: z.string(),
  technical_analysis: z.string(),
  tasks: z.array(leadTaskSchema),
  qa_plan: z.object({
    required: z.boolean(),
    testing_scope: z.array(z.string()),
    acceptance_criteria: z.array(z.string()),
  }),
  risks: z.array(z.string()),
  assumptions: z.array(z.string()),
});
export type LeadPlanOutput = z.infer<typeof leadPlanSchema>;

export const specialistReportSchema = z.object({
  task_id: z.string(),
  status: z.enum(["completed", "blocked", "failed"]),
  summary: z.string(),
  files_changed: z.array(z.string()),
  implementation_details: z.array(z.string()),
  tests: z.array(
    z.object({
      name: z.string(),
      status: z.enum(["passed", "failed", "not_run"]),
      evidence: z.string(),
    })
  ),
  blockers: z.array(z.string()),
  notes: z.array(z.string()),
});
export type SpecialistReportOutput = z.infer<typeof specialistReportSchema>;

export const qaReportSchema = z.object({
  status: z.enum(["pass", "fail", "blocked"]),
  summary: z.string(),
  test_results: z.array(
    z.object({
      scenario: z.string(),
      expected: z.string(),
      actual: z.string(),
      status: z.enum(["passed", "failed", "blocked"]),
      evidence: z.string(),
    })
  ),
  defects: z.array(
    z.object({
      description: z.string(),
      severity: z.enum(["critical", "high", "medium", "low"]),
      steps_to_reproduce: z.array(z.string()),
      expected: z.string(),
      actual: z.string(),
      responsible_role: z.string(),
    })
  ),
  untested_criteria: z.array(z.string()),
  recommendation: z.string(),
});
export type QaReportOutput = z.infer<typeof qaReportSchema>;
