
import { Suspense, useMemo, useState } from "react";
import { Link, useRouter, useSearchParams } from "@/lib/spaRouter";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../../api/functions/_generated/api";
import { ArrowRight, Check, CircleDashed, Download, FlaskConical, Loader2, Play, TriangleAlert, X } from "lucide-react";
import AppShell from "@/components/shell/AppShell";
import MessageText, { RoleMention } from "@/components/chat/MessageText";
import { PageHeader } from "@/components/ui/page-header";
import { useToast } from "@/components/Toasts";
import { taskStatusLabel } from "@/lib/taskStatus";
import { formatDuration, statusDot, statusTone } from "@/lib/runFormat";
import {
  PERMISSION_MODES,
  PERMISSION_MODE_HINTS,
  PERMISSION_MODE_LABELS,
  type PermissionMode,
} from "@/api/functions/lib/permissionModes";
import {
  buildOrchestestJson,
  evaluateOrchestest,
  orchestestFilename,
  type OrchestestMeta,
} from "@/lib/orchestest";
import webPackage from "../../package.json";

const APP_VERSION: string | null = typeof webPackage.version === "string" ? webPackage.version : null;

function downloadText(text: string, filename: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const CHECK_ICON = {
  pass: Check,
  warn: TriangleAlert,
  fail: X,
  pending: CircleDashed,
};

const CHECK_TONE = {
  pass: "text-ok",
  warn: "text-warn",
  fail: "text-danger",
  pending: "text-warn",
};

/** One row of the health check: what was inspected and what was seen. */
function CheckRow({ check }: { check: ReturnType<typeof evaluateOrchestest>["checks"][number] }) {
  const Icon = CHECK_ICON[check.status];
  return (
    <li className="flex items-start gap-3 px-4 py-3">
      <span className={`mt-0.5 shrink-0 ${CHECK_TONE[check.status]}`}>
        <Icon size={15} />
      </span>
      <div className="min-w-0">
        <p className="text-[13.5px] font-medium text-ink">{check.label}</p>
        <p className="mt-0.5 break-words text-[12.5px] text-ink-2">{check.detail}</p>
      </div>
    </li>
  );
}

function OrchestestPage() {
  const router = useRouter();
  const params = useSearchParams();
  const toast = useToast();
  const taskId = params.get("task") ?? undefined;
  const [prompt, setPrompt] = useState(params.get("prompt") ?? "");
  const [permissionMode, setPermissionMode] = useState<PermissionMode>("supervised");
  const [requestedAt, setRequestedAt] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const createTask = useMutation(api.tasks.createFromCommand);

  const projects = useQuery(api.projects.list, {});
  const run = useQuery(api.runs.get, taskId ? { taskId: taskId as never } : "skip");
  const verdict = useMemo(() => (run ? evaluateOrchestest(run) : null), [run]);

  const requestedProject = params.get("project") ?? "";
  const project =
    (projects ?? []).find((row) => String(row._id) === requestedProject) ?? projects?.[0] ?? null;
  const projectId = project ? String(project._id) : "";
  const projectName = project?.name ?? null;
  const meta: OrchestestMeta = {
    prompt: run?.task.command ?? prompt,
    projectId: projectId || null,
    projectName,
    permissionMode,
    taskId: taskId ?? null,
    requestedAt,
  };

  const submit = async () => {
    const command = prompt.trim();
    if (!command || !projectId || creating) return;
    setCreating(true);
    try {
      const id = await createTask({
        projectId: projectId as never,
        command,
        title: `Orchestrator test: ${command.slice(0, 80)}`,
        permissionMode,
      });
      setRequestedAt(Date.now());
      router.replace(`/orchestest?project=${projectId}&task=${id}`);
    } catch (err) {
      toast("error", "Could not start the test", err instanceof Error ? err.message : "Please try again.");
    } finally {
      setCreating(false);
    }
  };

  const reset = () => {
    setPrompt("");
    setRequestedAt(null);
    router.replace(projectId ? `/orchestest?project=${projectId}` : "/orchestest");
  };

  const exportJson = () => {
    if (!run) return;
    const exportedAt = Date.now();
    try {
      downloadText(buildOrchestestJson(run, meta, { exportedAt, appVersion: APP_VERSION }), orchestestFilename(meta, exportedAt));
      toast("success", "Test result exported", "JSON downloaded");
    } catch (err) {
      toast("error", "Export failed", err instanceof Error ? err.message : "Please try again.");
    }
  };

  const planning = run?.routing?.planner;
  const routedSubtasks = run?.routing?.subtasks ?? [];

  return (
    <AppShell projectId={projectId || undefined} maxWidth="max-w-4xl">
          <PageHeader
            eyebrow={projectName ?? "All projects"}
            title="Orchestrator test"
            leading={
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-field border border-line bg-panel text-ink-2">
                <FlaskConical size={17} />
              </span>
            }
            meta={
              <p className="text-[13.5px] text-ink-2">
                Send a prompt through the real task pipeline, then inspect how the orchestrator classified, planned,
                routed and executed it. Nothing here runs outside the app.
              </p>
            }
          />

          <section
            aria-label="Test input"
            className="mt-6 overflow-hidden rounded-2xl border border-line bg-panel shadow-card"
          >
            <div className="space-y-4 p-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="min-w-0">
                  <span className="text-caption">Project</span>
                  <p className="mt-1.5 truncate text-[13.5px] text-ink">
                    {projectName ?? (projects ? "No projects yet" : "Loading projects…")}
                  </p>
                </div>
                <label className="block">
                  <span className="text-caption">Permission mode</span>
                  <select
                    value={permissionMode}
                    onChange={(e) => setPermissionMode(e.target.value as PermissionMode)}
                    aria-label="Permission mode"
                    className="mt-1.5 w-full rounded-field border border-line bg-panel px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ink/30"
                  >
                    {PERMISSION_MODES.map((mode) => (
                      <option key={mode} value={mode}>
                        {PERMISSION_MODE_LABELS[mode]}
                      </option>
                    ))}
                  </select>
                  <span className="mt-1 block text-[12px] text-ink-3">{PERMISSION_MODE_HINTS[permissionMode]}</span>
                </label>
              </div>

              <label className="block">
                <span className="text-caption">Prompt</span>
                <textarea
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                      e.preventDefault();
                      void submit();
                    }
                  }}
                  rows={4}
                  placeholder="e.g. Read the README and summarise what this project does"
                  aria-label="Prompt"
                  className="mt-1.5 w-full resize-y rounded-field border border-line bg-panel px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ink/30"
                />
              </label>

              {prompt.includes("@") && (
                <div className="rounded-field border border-line bg-canvas px-3 py-2">
                  <p className="text-caption">Mention preview</p>
                  <div className="mt-1">
                    <MessageText content={prompt} size="sm" />
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void submit()}
                  disabled={creating || !prompt.trim() || !projectId}
                  className="inline-flex h-9 items-center gap-1.5 rounded-field bg-ink px-3.5 text-[13px] font-medium text-canvas outline-none hover:bg-ink/85 focus-visible:ring-2 focus-visible:ring-ink/30 disabled:opacity-50"
                >
                  {creating ? <Loader2 size={15} className="animate-spin" /> : <Play size={15} />}
                  {creating ? "Starting…" : "Run test"}
                </button>
                {taskId && (
                  <button
                    type="button"
                    onClick={reset}
                    className="inline-flex h-9 items-center rounded-field border border-line px-3 text-[13px] text-ink-2 outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ink/30"
                  >
                    New test
                  </button>
                )}
                <span className="text-[12px] text-ink-3">⌘/Ctrl + Enter to run</span>
              </div>
            </div>
          </section>

          {!taskId ? (
            <div className="mt-6 flex flex-col items-center rounded-2xl border border-dashed border-line px-5 py-12 text-center">
              <span className="flex h-11 w-11 items-center justify-center rounded-field bg-inset text-ink-3">
                <FlaskConical size={18} />
              </span>
              <p className="mt-4 text-[13.5px] text-ink-2">Enter a prompt and run the test.</p>
              <p className="mt-1 text-[12.5px] text-ink-3">
                The result shows each orchestration stage as it completes, and can be exported as JSON.
              </p>
            </div>
          ) : run === undefined ? (
            <div className="mt-6 space-y-3" aria-label="Loading test result">
              <div className="h-24 rounded-2xl border border-line bg-panel" />
              <div className="h-40 rounded-2xl border border-line bg-panel" />
            </div>
          ) : run === null || !verdict ? (
            <p className="mt-10 text-[14px] text-ink-2">This run no longer exists.</p>
          ) : (
            <>
              <section
                aria-label="Test verdict"
                className="mt-6 overflow-hidden rounded-2xl border border-line bg-panel shadow-card"
              >
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-4">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className={`h-2 w-2 rounded-md ${statusDot(run.task.status)}`} aria-hidden="true" />
                      <h2 className="text-[15px] font-semibold text-ink">Result</h2>
                      <span className={`text-[13px] font-medium ${CHECK_TONE[verdict.status === "running" ? "pending" : verdict.status]}`}>
                        {verdict.status === "pass"
                          ? "Passed"
                          : verdict.status === "warn"
                            ? "Needs attention"
                            : verdict.status === "fail"
                              ? "Problems found"
                              : "Running"}
                      </span>
                    </div>
                    <p className="mt-1 text-[13px] text-ink-2">{verdict.summary}</p>
                    <p className="mt-0.5 text-[12px] text-ink-3">
                      {taskStatusLabel(run.task.status)} · {formatDuration(run.totals.durationMs ?? 0)} · {run.totals.calls} LLM call(s)
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={exportJson}
                      className="inline-flex h-8 items-center gap-1.5 rounded-field border border-line bg-panel px-2.5 text-[12.5px] text-ink-2 outline-none hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-ink/30"
                    >
                      <Download size={14} /> Export JSON
                    </button>
                    <Link
                      href={`/runs/${taskId}`}
                      className="inline-flex h-8 items-center gap-1.5 rounded-field border border-line bg-panel px-2.5 text-[12.5px] text-ink-2 outline-none hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-ink/30"
                    >
                      Full trace <ArrowRight size={14} />
                    </Link>
                  </div>
                </div>
                <ul className="divide-y divide-line">
                  {verdict.checks.map((check) => (
                    <CheckRow key={check.id} check={check} />
                  ))}
                </ul>
              </section>

              <section aria-label="Prompt" className="mt-4 overflow-hidden rounded-2xl border border-line bg-panel shadow-card">
                <div className="border-b border-line px-4 py-3">
                  <h2 className="text-[13.5px] font-medium text-ink">Prompt</h2>
                  <p className="mt-0.5 text-[12px] text-ink-3">The instruction as the orchestrator received it.</p>
                </div>
                <div className="px-4 py-3">
                  <MessageText content={run.task.command ?? run.task.title} size="sm" />
                </div>
              </section>

              {verdict.finalError && (
                <p className="mt-4 rounded-lg border border-line px-3 py-2 text-[13px] text-danger">{verdict.finalError}</p>
              )}

              <section aria-label="How it was routed" className="mt-6 overflow-hidden rounded-2xl border border-line bg-panel shadow-card">
                <div className="border-b border-line px-4 py-3">
                  <h2 className="text-[13.5px] font-medium text-ink">How it was routed</h2>
                  <p className="mt-0.5 text-[12px] text-ink-3">Recorded planner decision and agent assignment.</p>
                </div>
                <dl className="grid gap-x-6 gap-y-3 px-4 py-4 sm:grid-cols-2">
                  <div>
                    <dt className="text-caption">Planner</dt>
                    <dd className="mt-1 text-[13px] text-ink">{planning?.mode ?? "unknown"}</dd>
                  </div>
                  <div>
                    <dt className="text-caption">Strategy</dt>
                    <dd className="mt-1 text-[13px] text-ink">{planning?.strategy ?? "Not recorded"}</dd>
                  </div>
                </dl>
                {run.handoffs.length > 0 && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line px-4 py-3 text-[12.5px] text-ink-2">
                    <span className="text-ink-3">Hand-offs</span>
                    {run.handoffs.map((handoff) => (
                      <span key={`${handoff.from}-${handoff.to}`} className="flex items-center gap-1.5">
                        <RoleMention role={handoff.from} />
                        <ArrowRight size={12} className="text-ink-3" />
                        <RoleMention role={handoff.to} />
                        {handoff.count > 1 && <span className="tabular-nums text-ink-3">×{handoff.count}</span>}
                      </span>
                    ))}
                  </div>
                )}
                {routedSubtasks.length > 0 && (
                  <ul className="divide-y divide-line border-t border-line">
                    {routedSubtasks.map((subtask) => (
                      <li key={subtask.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
                        <span className="min-w-0 flex-1 truncate text-[13px] text-ink">{subtask.title}</span>
                        <span className="text-[12px] text-ink-3">{subtask.capability}</span>
                        <span className="text-[12px]">{subtask.role ? <RoleMention role={subtask.role} /> : "Unassigned"}</span>
                        {subtask.match && <span className="text-[12px] text-ink-3">{subtask.match} match</span>}
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section aria-label="Timeline" className="mt-6 overflow-hidden rounded-2xl border border-line bg-panel shadow-card">
                <div className="flex items-baseline justify-between border-b border-line px-4 py-3">
                  <h2 className="text-[13.5px] font-medium text-ink">Timeline</h2>
                  <span className="text-[12px] tabular-nums text-ink-3">{run.steps.length} steps</span>
                </div>
                {run.steps.length === 0 ? (
                  <p className="px-4 py-6 text-center text-[13px] text-ink-3">No steps recorded yet.</p>
                ) : (
                  <ul className="divide-y divide-line">
                    {run.steps.map((step) => (
                      <li key={step.id} className="flex items-center gap-3 px-4 py-2.5">
                        <span className={`h-1.5 w-1.5 shrink-0 rounded-md ${statusDot(step.status)}`} aria-hidden="true" />
                        <span className="flex w-20 shrink-0 items-center truncate text-[12px] text-ink-3">
                          {step.role ? <RoleMention role={step.role} /> : step.type}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-[13px] text-ink">{step.title}</span>
                        <span className={`shrink-0 text-[12px] ${statusTone(step.status) === "danger" ? "text-danger" : "text-ink-3"}`}>
                          {step.status.replaceAll("_", " ")}
                        </span>
                        <span className="w-14 shrink-0 text-right text-[12px] tabular-nums text-ink-3">
                          {step.durationMs !== undefined && step.durationMs > 0 ? formatDuration(step.durationMs) : ""}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </>
          )}
    </AppShell>
  );
}

export default function OrchestestPageWrapper() {
  return (
    <Suspense fallback={null}>
      <OrchestestPage />
    </Suspense>
  );
}
