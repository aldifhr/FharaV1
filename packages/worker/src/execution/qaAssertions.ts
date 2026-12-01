import * as fs from "node:fs/promises";
import type { Page } from "playwright";
import { resolveSandboxPath } from "@/tools/sandbox";
import type { QaCheck } from "@/types/qa";

/** One bounded, requirement-linked assertion planned for a QA subtask. */
export interface RequirementQaAssertion {
  requirementId: string;
  /** Exact user-visible text. */
  visibleText?: string;
  /** CSS selector for an element-count assertion. */
  selector?: string;
  /** Minimum matching visible elements; defaults to 1. */
  minCount?: number;
  /** Package that must be declared AND installed. */
  packageName?: string;
}

type RecordCheck = (check: Omit<QaCheck, "status"> & { status: QaCheck["status"] }) => Promise<void>;

/**
 * Read-only proof that a package was actually installed: the manifest must
 * declare it AND a matching package.json must exist under node_modules. A
 * manifest edit alone (or a changed source importing it) is not evidence.
 */
export async function checkPackageInstalled(
  workspaceRoot: string,
  name: string
): Promise<{ installed: boolean; declared: boolean }> {
  let installed = false;
  let declared = false;
  try {
    const installedManifest = JSON.parse(
      await fs.readFile(resolveSandboxPath(workspaceRoot, `node_modules/${name}/package.json`), "utf8")
    ) as { name?: unknown };
    installed = installedManifest.name === name;
  } catch {
    // Not installed: never turn a missing module into a pass.
  }
  try {
    const workspaceManifest = JSON.parse(
      await fs.readFile(resolveSandboxPath(workspaceRoot, "package.json"), "utf8")
    ) as { dependencies?: Record<string, unknown>; devDependencies?: Record<string, unknown> };
    declared = Boolean(workspaceManifest.dependencies?.[name] ?? workspaceManifest.devDependencies?.[name]);
  } catch {
    // No manifest: report it separately rather than hiding the installed fact.
  }
  return { installed, declared };
}

/** Run the planned assertions on an already-loaded page and record each one. */
export async function runQaAssertions(input: {
  page: Page;
  workspaceRoot: string;
  baseUrl: string;
  assertions: RequirementQaAssertion[];
  record: RecordCheck;
}): Promise<void> {
  const { page, workspaceRoot, baseUrl, assertions, record } = input;
  for (const assertion of assertions) {
    const recordAssertion = (operator: string, expected: string, actual: string, status: "passed" | "failed", evidence: string) =>
      record({
        label: `requirement ${assertion.requirementId}: ${operator}`,
        requirementId: assertion.requirementId,
        objective: `Verify the planned ${operator} assertion for requirement ${assertion.requirementId}`,
        steps: operator === "package installed" ? ["Read the workspace package.json and node_modules entry"] : [`Load ${baseUrl}`, `Locate ${operator}`],
        expected,
        actual,
        status,
        details: status === "passed" ? "Requirement-linked assertion passed" : "Requirement-linked assertion did not pass",
        evidence,
      });
    if (assertion.visibleText) {
      const locator = page.getByText(assertion.visibleText, { exact: true });
      const count = await locator.count();
      const visible = count === 1 && await locator.isVisible().catch(() => false);
      await recordAssertion(
        "visible text",
        `Exactly one visible element contains the exact text “${assertion.visibleText}”`,
        count === 0 ? "No exact text match was found" : count > 1 ? `Found ${count} exact text matches` : visible ? "One exact text match is visible" : "One exact text match exists but is not visible",
        visible ? "passed" : "failed",
        `exact text match count=${count}; visible=${visible}`
      );
    } else if (assertion.selector) {
      const minCount = assertion.minCount ?? 1;
      const locator = page.locator(assertion.selector);
      const count = await locator.count();
      let visibleCount = 0;
      for (let index = 0; index < count && visibleCount < minCount; index += 1) {
        if (await locator.nth(index).isVisible().catch(() => false)) visibleCount += 1;
      }
      const ok = visibleCount >= minCount;
      await recordAssertion(
        "selector",
        `At least ${minCount} visible element(s) match ${assertion.selector}`,
        `${visibleCount} of ${count} matching element(s) are visible`,
        ok ? "passed" : "failed",
        `selector=${assertion.selector}; minCount=${minCount}; visible=${visibleCount}; total=${count}`
      );
    } else if (assertion.packageName) {
      const name = assertion.packageName;
      const { installed, declared } = await checkPackageInstalled(workspaceRoot, name);
      const ok = installed && declared;
      await recordAssertion(
        "package installed",
        `Package ${name} is both declared in package.json and present under node_modules`,
        `declared=${declared}; installed=${installed}`,
        ok ? "passed" : "failed",
        `package=${name}; declared=${declared}; installed=${installed}`
      );
    }
  }
}
