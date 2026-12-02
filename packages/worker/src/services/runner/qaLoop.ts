import { repeatedOutputStop } from "./repeatGuard";
import type { RunContext } from "./types";
import type { PlanSubtask } from "@/types";
import { qaFindings } from "./setup";
import { formatReviewFindings } from "@/orchestrator/reviewLoop";
import { capabilitiesOf } from "@/orchestrator/capabilities";
import { CAPABILITY } from "@/types";
import { qaScope } from "@/execution/qaScope";
import { decideFixOwner } from "@/orchestrator/decisionEngine";
import { applyOrRequestFixApproval } from "./fixApply";
import { reReviewAfterFix } from "./execute/phases/review";
import { buildQaCard, plannedQaRows, postStageCard } from "./cards";

// Moved to the Decision Engine (L7); re-exported for existing importers.
export { pickQaFixOwner } from "@/orchestrator/decisionEngine";

/** The viewport a QA check says it ran on ("mobile viewport" → "mobile"), or null. */
function viewportOfCheckLabel(label: string): string | null {
  const suffix = " viewport";
  if (!label.endsWith(suffix)) return null;
  const name = label.slice(0, -suffix.length);
  // "structural viewport" labels the single fallback pass, not a viewport.
  return name && name !== "structural" ? name : null;
}

/**
 * The QA correction loop (plan 012 step 2): a failing QA verdict spawns a
 * fix subtask carrying the QA failure as findings, applies its staged files,
 * and the same QA nodes re-run — bounded by maxReviewIterations. Extracted
 * verbatim from executePlan; state that used to be captured is threaded
 * through `ctx`.
 *
 * Loop ownership: while this loop runs (including its fix subtasks), the
 * objective is not judgeable — same rule as the review loop.
 */
export async function runQaLoop(ctx: RunContext): Promise<boolean> {
  const {
    qaNodes,
    plan,
    state,
    runCompleted,
    dynamicKeys,
    chainByKey,
    fixDepthByKey,
    persistDynamic,
    deps,
    input,
    taskId,
    project,
    agents,
  } = ctx;
  const qaAgent = () =>
    agents.find((a) => a.role === "qa") ||
    agents.find((a) => capabilitiesOf(a).includes(CAPABILITY.BROWSER_TESTING));
  const runNodes = (nodes: PlanSubtask[]) => ctx.runNodes(nodes);
  if (qaNodes.length === 0) return true;
  const verificationOnly =
    plan.subtasks.length > 0 && plan.subtasks.every((node) => node.kind === "qa");
  const qaRequired = deps.policy.qaRequired === true || verificationOnly;
  const requiredReason = deps.policy.qaRequired
    ? "QA is required (QA_REQUIRED)"
    : "browser verification was explicitly requested";
  const scope = qaScope(plan, input.task.command);
  const visual = scope.visual;
  const responsive = scope.responsive;
  /** Plan 019: post / update the QA checklist card (best-effort). */
  const postQaCard = async (
    outcome: "running" | "passed" | "failed" | "blocked",
    extra: { reason?: string; issues?: string[]; content?: string } = {}
  ) => {
    const live = ctx.qaCard;
    const checks = qaNodes.flatMap((node) => state.qaChecks?.[node.key] ?? []);
    await postStageCard(deps.api, {
      taskId,
      projectId: project._id,
      agentId: qaAgent()?._id,
      kind: "qa",
      content: extra.content,
      data: buildQaCard({
        outcome,
        iteration: live?.iteration ?? 0,
        reason: extra.reason,
        checks,
        rows: live?.rows,
        issues: extra.issues,
        fallbackUrl: live?.url ?? input.qaBaseUrl,
        idempotencyKey: live?.key ?? `qa:${outcome}:${Date.now()}`,
      }),
    });
  };
  /** One clear QA-skipped note; fails only when QA is required. */
  const reportBlocked = async (reason: string): Promise<boolean> => {
    await postQaCard("blocked", { reason });
    ctx.qaCard = undefined;
    await deps.api.logEvent({
      taskId,
      projectId: project._id,
      type: "qa.blocked",
      payload: { reason, required: qaRequired },
      message: `QA skipped: ${reason}`,
      level: "warn",
    });
    await deps.api.appendAgentMessage({
      projectId: project._id,
      taskId,
      agentId: qaAgent()?._id as any,
      content: `QA skipped: ${reason}. No browser checks ran${
        qaRequired ? ` and ${requiredReason}, so the task cannot complete.` : "; this is a setup/scope note, not a code defect."
      }`,
    });
    if (qaRequired) {
      state.feedback.push(`${requiredReason} but blocked: ${reason}`);
      return false;
    }
    return true;
  };
  ctx.inStageLoop = true;
  try {
    // Resume/recovery: when QA already passed pre-interruption, its
    // verdict is seeded by buildStateFromDb. Re-running it would
    // duplicate the QA messages and burn another full pass, so the
    // stage is satisfied without re-running.
    if (qaNodes.every((node) => state.qaVerdicts[node.key] === "passed")) {
      return true;
    }

    // Runtime gates (QA policy §5): QA runs only on APPLIED changes in a
    // browser-runnable project. Otherwise it is skipped with a clear note
    // (verdict "blocked"), never a fix loop and never a failed task unless
    // qaRequired.
    // (Browser-runnability is checked by the QA executor itself, which
    // reports a non-runnable project as a "blocked" verdict.)
    // A verification-only task IS the work: there is no diff to gate on.
    const skipReason =
      state.fileChanges.size === 0 && !verificationOnly
        ? "no code changes were applied, so there is nothing new to check in the browser"
        : null;
    if (skipReason) {
      for (const node of qaNodes) {
        state.qaVerdicts[node.key] = "blocked";
        state.qaChecks = {
          ...(state.qaChecks ?? {}),
          [node.key]: [{ label: "qa-environment", status: "inconclusive", details: skipReason }],
        };
        runCompleted.add(node.key);
        await deps.api
          .updateSubtask({
            taskId,
            key: node.key,
            status: "completed",
            output: `QA verdict: blocked — QA skipped: ${skipReason}.`,
          })
          .catch(() => undefined);
      }
      return await reportBlocked(skipReason);
    }

    // QA has its own (smaller) fix budget: at most 1 automatic round by default.
    const maxIterations = deps.policy.qaMaxFixIterations ?? deps.policy.maxReviewIterations;
    // A resumed run (after an ask-mode fix approval) continues the count,
    // so the bound holds across pauses and fix keys never collide.
    const priorFixes = plan.subtasks.filter((c) => c.key.startsWith("fix_qa_")).length;

    for (let iteration = priorFixes; iteration <= maxIterations; iteration += 1) {
      for (const node of qaNodes) {
        delete state.qaVerdicts[node.key];
        // The loop deliberately re-runs its own QA nodes: clear this run's
        // completion mark so the scheduler executes them again.
        runCompleted.delete(node.key);
      }

      ctx.qaCard = {
        // One QA card for the whole stage: the running checklist and every
        // later outcome (failed round, fix, re-run, pass) rewrite this
        // message instead of posting another one per pass.
        key: "qa:stage",
        iteration,
        rows: plannedQaRows(responsive),
        url: input.qaBaseUrl,
        agentId: qaAgent()?._id,
      };
      await postQaCard("running");
      const qaRun = await runNodes(qaNodes);
      if (qaRun.status === "cancelled") {
        await postQaCard("failed", { reason: "QA was cancelled" });
        ctx.qaCard = undefined;
        return false;
      }

      // Environment-blocked QA (no browser / deps / dev script) is not a
      // code defect: report it once, never route it to a fix.
      const blockedNodes = qaNodes.filter((node) => state.qaVerdicts[node.key] === "blocked");
      const failedNodes = qaNodes.filter(
        (node) => state.qaVerdicts[node.key] !== "passed" && state.qaVerdicts[node.key] !== "blocked"
      );
      if (blockedNodes.length > 0 && failedNodes.length === 0) {
        const reason =
          blockedNodes
            .flatMap((node) => state.qaChecks?.[node.key] ?? [])
            .find((check) => check.label === "qa-environment")?.details ??
          "the QA environment could not run browser checks";
        return await reportBlocked(reason);
      }
      if (qaRun.status === "completed" && failedNodes.length === 0) {
        await deps.api.logEvent({
          taskId,
          projectId: project._id,
          type: "qa.passed",
          payload: { iteration },
          message: "QA passed: the executed browser checks succeeded.",
        });
        await postQaCard("passed");
        ctx.qaCard = undefined;
        const qaAgentDef = qaAgent();
        if (qaAgentDef) {
          // Describe what actually ran, not a boilerplate list: the URL
          // that was checked and the checks that executed. The plan-level
          // intent is authoritative (a prohibition like "no screenshots"
          // must never be read as a request for visual checks just
          // because the word appears). No @QA mention here: the message
          // is authored by the QA agent itself, so a leading self-tag
          // reads as QA talking about itself.
          const ranChecks = qaNodes.flatMap((node) => state.qaChecks?.[node.key] ?? []);
          // Only the viewports whose check actually ran may be claimed: the
          // plan's intent is not evidence, and a pass that fell back to one
          // structural check must never report three widths as passed.
          const ranViewports = [
            ...new Set(ranChecks.map((check) => viewportOfCheckLabel(check.label)).filter((name): name is string => Boolean(name))),
          ];
          const passedCount = ranChecks.filter((check) => check.status === "passed").length;
          const baselineOnly = ranChecks.some((check) => /baseline created/i.test(check.details ?? ""));
          // Same source as executeQa: the resolved URL recorded in the
          // "application reachable" check (the threaded qaBaseUrl may be
          // unset when the project has no qaUrl/devUrl configured).
          const checked =
            ranChecks.find((check) => check.label === "application reachable")?.details ??
            input.qaBaseUrl ??
            "the app";
          const detail =
            ranChecks.length > 0
              ? `Checked ${checked} — ${passedCount}/${ranChecks.length} checks ok: ${ranChecks
                  .map((check) => check.label)
                  .join(", ")}.`
              : "";
          const preExisting = [
            ...new Set(ranChecks.flatMap((check) => check.preExisting ?? [])),
          ];
          const preExistingNote = preExisting.length > 0
            ? ` Warning: ${preExisting.length} console error(s) are pre-existing, not caused by this change: ${preExisting
                .join(" | ")
                .slice(0, 600)}.`
            : "";
          if (preExisting.length > 0) {
            await deps.api.logEvent({
              taskId,
              projectId: project._id,
              type: "qa.warning",
              payload: { iteration, preExisting: preExisting.slice(0, 10) },
              message: "QA found pre-existing console errors (not caused by this change).",
              level: "warn",
            });
          }
          await deps.api.appendAgentMessage({
            projectId: project._id,
            taskId,
            agentId: qaAgentDef._id as any,
            content: `QA checks passed. ${detail}${preExistingNote}${
              visual
                ? baselineOnly
                  ? " Visual baseline created, no comparison yet (first visual run)."
                  : " Screenshots compared against the previous baseline."
                : ranViewports.length > 0
                  ? ` Responsive checks passed at ${ranViewports.join(", ")}; no screenshot comparison.`
                  : " Structural checks only — no viewport checks or visual comparison."
            } Task-specific behaviour was not asserted automatically.`,
          });
        }
        return true;
      }

      if (qaRun.status !== "completed" && failedNodes.length === 0) {
        await postQaCard("failed", { reason: "QA did not complete" });
        ctx.qaCard = undefined;
        return false;
      }

      // Synthesize findings from the QA checks/failures on the outcomes.
      // A check that names no file gets its owner from the plan's scopes or
      // the run's changed files (`claimPaths`), so the loop spawns a fix
      // instead of stopping as "unowned".
      const findings = qaFindings(qaRun, failedNodes);
      await postQaCard("failed", {
        issues: findings.map((finding) => finding.description.replace(/^QA /, "")),
        reason: iteration >= maxIterations ? "Still failing after the automatic fix round" : "A fix round is starting",
      });
      ctx.qaCard = undefined;
      await deps.api.logEvent({
        taskId,
        projectId: project._id,
        type: "qa.failed",
        payload: { iteration, findings },
        message: `QA reported ${findings.length} issue(s) requiring revision.`,
        level: "warn",
      });

      const qaRepeat = await repeatedOutputStop(
        ctx,
        "qa",
        findings.map((finding) => finding.description).join("\n")
      );
      if (qaRepeat) {
        state.feedback.push(qaRepeat);
        return false;
      }
      // L7: the Decision Engine owns "who fixes this, or does the loop stop?"
      // (QA prefers UI implementers; one shared owner rule otherwise).
      const next = decideFixOwner(
        {
          kind: "fix_needed",
          facts: { stage: "qa", round: iteration, maxRounds: maxIterations, findings, nodes: plan.subtasks, writerByKey: ctx.agentByKey, agents, isFixNode: (key) => (fixDepthByKey.get(key) ?? 0) > 0, claimPaths: Array.from(state.fileChanges.keys()) },
        },
        ctx.uniqueSubtaskKey
      );
      switch (next.kind) {
        case "block":
          if (next.reason === "exhausted") {
            // Decision Outcome Calibration: the loop's stop decision.
            await Promise.resolve(
              deps.api.logEvent({
                taskId,
                projectId: project._id,
                type: "qa.loop_stopped",
                payload: { iteration, maxIterations, findings: findings.length, reason: "max_iterations" },
                level: "warn",
              })
            ).catch(() => undefined);
            state.feedback.push(
              `QA still failing after ${maxIterations} fix attempt(s): ${findings
                .map((finding) => finding.description)
                .join("; ")}`
            );
            return false;
          }
          // Nobody owns it: stop with a reason instead of guessing.
          await Promise.resolve(
            deps.api.logEvent({
              taskId,
              projectId: project._id,
              type: "qa.fix_unowned",
              payload: { iteration, findings: findings.length, reason: "no implementer owns the tested code" },
              level: "warn",
            })
          ).catch(() => undefined);
          state.feedback.push("No implementer agent owns the code behind these QA failures, so no fix was attempted");
          return false;
        case "spawn_fix":
          break;
      }
      const implementer = next.agent;
      const fixSubtask = next.nodes[0];
      plan.subtasks.push(fixSubtask);
      // Pin the fix to the owner (assign() would re-route by capability).
      ctx.agentByKey.set(fixSubtask.key, implementer);
      dynamicKeys.add(fixSubtask.key);
      // The QA loop owns this fix: register it as a fix-depth-1 node on its
      // own chain so an orchestrator evaluation of its outcome can never
      // spawn a second, duplicate fix subtask (mirrors the review loop).
      chainByKey.set(fixSubtask.key, [fixSubtask.capability]);
      fixDepthByKey.set(fixSubtask.key, 1);
      await persistDynamic([fixSubtask], "fix");
      state.priorOutputs.set(`${fixSubtask.key}-findings`, formatReviewFindings(findings));

      await deps.api.logEvent({
        taskId,
        projectId: project._id,
        type: "qa.fix_started",
        payload: {
          iteration: iteration + 1,
          findings: findings.length,
          agent: implementer.name,
        },
        level: "warn",
      });

      const fixRun = await runNodes([fixSubtask]);
      if (fixRun.status !== "completed") {
        state.feedback.push(`QA fix attempt ${iteration + 1} failed`);
        return false;
      }
      // The fix's staged changes must reach the workspace before QA
      // re-runs, otherwise QA validates the pre-fix app and can never
      // pass. In ask mode the fix is NOT silently applied: an approval is
      // requested and the task pauses (QA audit P0-4).
      // Exec-pipeline: the fix made a new snapshot; it is re-reviewed before
      // it lands and QA re-runs.
      const reReview = await reReviewAfterFix(ctx, "QA", fixSubtask.key);
      if (!reReview.approved) return false;
      const landed = await applyOrRequestFixApproval(ctx, fixSubtask, "QA", reReview.fixKeys);
      if (landed === "waiting_approval") return false;
      if (landed === "failed") {
        state.feedback.push(`QA fix attempt ${iteration + 1} could not be applied`);
        return false;
      }
    }

    return false;
  } finally {
    ctx.inStageLoop = false;
  }
}
