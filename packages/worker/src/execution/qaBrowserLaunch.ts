import { existsSync } from "node:fs";
import { access } from "node:fs/promises";
import { chromium, firefox, webkit, type BrowserType, type LaunchOptions } from "playwright";
import { wenv } from "@fhara/config/worker";
import { settingEnv } from "@/api/functions/lib/appSettings";

/**
 * Which Playwright engine QA drives and how it is launched.
 *
 * Chromium stays the default (and the one QA_CHROMIUM_PATH overrides on
 * linux-arm64, where Playwright's CDN has no build). Firefox and WebKit are
 * offered to the QA agent so a task can ask for the engine the app targets;
 * their launch options are the plain headless launch, since the sandbox
 * overrides below only exist for Chromium.
 */
export type QaBrowserEngine = "chromium" | "firefox" | "webkit";

export const QA_BROWSER_ENGINES: readonly QaBrowserEngine[] = ["chromium", "firefox", "webkit"];

export function isQaBrowserEngine(value: unknown): value is QaBrowserEngine {
  return value === "chromium" || value === "firefox" || value === "webkit";
}

const BROWSER_TYPES: Record<QaBrowserEngine, BrowserType> = { chromium, firefox, webkit };

export function qaBrowserType(engine: QaBrowserEngine = "chromium"): BrowserType {
  return BROWSER_TYPES[engine];
}

/**
 * Browser launch options. QA_CHROMIUM_PATH (fallback
 * PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) points at a system Chromium, e.g.
 * on linux-arm64 where Playwright's CDN has no build. --no-sandbox is added
 * when QA_CHROMIUM_NO_SANDBOX=1, when running as root, or inside a
 * container (/.dockerenv), where Chromium's sandbox cannot start.
 */
export function chromiumLaunchOptions(): { headless: true; executablePath?: string; args?: string[] } {
  const executablePath =
    wenv("QA_CHROMIUM_PATH", settingEnv) || process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?.trim() || undefined;
  // undefined = auto (root or container), false = off, true = on.
  const flag = wenv("QA_CHROMIUM_NO_SANDBOX", settingEnv);
  const isRoot = typeof process.getuid === "function" && process.getuid() === 0;
  let inContainer = false;
  try {
    inContainer = existsSync("/.dockerenv");
  } catch {
    inContainer = false;
  }
  const noSandbox = flag === false ? false : flag === true || isRoot || inContainer;
  return {
    headless: true,
    ...(executablePath ? { executablePath } : {}),
    ...(noSandbox ? { args: ["--no-sandbox"] } : {}),
  };
}

/** Launch options for one engine: Chromium keeps its sandbox overrides. */
export function qaLaunchOptions(engine: QaBrowserEngine = "chromium"): LaunchOptions {
  if (engine === "chromium") return chromiumLaunchOptions();
  return { headless: true };
}

/** The install hint for an engine whose binary is missing on this machine. */
export function browserInstallHint(engine: QaBrowserEngine = "chromium"): string {
  return engine === "chromium"
    ? "Chromium is not installed on the worker (run: npx playwright install chromium, or set QA_CHROMIUM_PATH to a system Chromium)"
    : `${engine} is not installed on the worker (run: npx playwright install ${engine})`;
}

/** True when the engine's binary is present on this machine. */
export async function browserInstalledFor(engine: QaBrowserEngine = "chromium"): Promise<boolean> {
  try {
    const executable =
      engine === "chromium"
        ? (chromiumLaunchOptions().executablePath ?? chromium.executablePath())
        : BROWSER_TYPES[engine].executablePath();
    if (!executable) return false;
    await access(executable);
    return true;
  } catch {
    return false;
  }
}

/** True when the default (Chromium) binary is present. */
export async function browserInstalled(): Promise<boolean> {
  return browserInstalledFor("chromium");
}
