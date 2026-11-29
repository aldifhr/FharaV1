import { describe, expect, it } from "vitest";
import { runCommand, shouldUseShell } from "@/tools/runCommand";
import { isInteractiveCommand, isOneShotCommand, oneShotCommandLines } from "@/utils/commandStreaming";

// Plan 024: there is no hardcoded command list any more. `runCommand` runs one
// exact argv, refuses the L2 shell guard cases outright, and refuses everything
// without an approval row.
describe("command execution gate", () => {
  it("refuses a command without an approval row", async () => {
    await expect(runCommand("/tmp", "git", ["status"])).rejects.toThrow(/no approval recorded/);
    await expect(runCommand("/tmp", "npm", ["install", "next"])).rejects.toThrow(/no approval recorded/);
  });

  it("runs an approved argv past the gate", async () => {
    const result = await runCommand(process.cwd(), "git", ["--version"], { approved: true });
    expect(`${result.stdout}${result.stderr}`).not.toContain("no approval recorded");
  });

  it("the L2 shell guard refuses before the approval", async () => {
    await expect(runCommand("/tmp", "printenv", [], { approved: true })).rejects.toThrow(/blocked by rule/);
  });
});

describe("streaming split (a performance choice, not a permission one)", () => {
  it("one-shot reads run on exec, everything else streams through the PTY", () => {
    expect(isOneShotCommand("git", ["status"])).toBe(true);
    expect(isInteractiveCommand("git", ["status"])).toBe(false);
    expect(isInteractiveCommand("npm", ["run", "test"])).toBe(true);
    expect(isInteractiveCommand("npx", ["create-next-app@latest", "."])).toBe(true);
    expect(isInteractiveCommand("cargo", ["build"])).toBe(true);
    for (const line of oneShotCommandLines()) {
      const [command, ...args] = line.split(" ");
      expect(isOneShotCommand(command, args)).toBe(true);
      expect(isInteractiveCommand(command, args)).toBe(false);
    }
  });
});

describe("shell handling for cross-platform exec", () => {
  it("uses a shell for npm/npx (Windows .cmd shims)", () => {
    expect(shouldUseShell("npm")).toBe(true);
    expect(shouldUseShell("npx")).toBe(true);
  });

  it("spawns git and node directly", () => {
    expect(shouldUseShell("git")).toBe(false);
    expect(shouldUseShell("node")).toBe(false);
  });
});
