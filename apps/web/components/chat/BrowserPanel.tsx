import { useEffect, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, ExternalLink, Globe, RefreshCw } from "lucide-react";
import { useMutation } from "convex/react";
import { api } from "../../../api/functions/_generated/api";
import { useToast } from "../Toasts";
import { browsableAddress, resolvePreviewUrl } from "@/lib/previewUrl";

type PreviewEvent = { type?: unknown; payload?: unknown };

type ProjectLike = { _id?: string; name?: string; devUrl?: string; qaUrl?: string } | null | undefined;

const TOOLBAR_BUTTON =
  "flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] text-ink-2 outline-none transition hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-brand/40 disabled:opacity-40";

/** Where the panel is: a list of addresses and the one on screen. */
type Trail = { visits: string[]; at: number };

function hostOf(url: string | null): string {
  if (!url) return "";
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}

/**
 * The project's browser: its own app in a real page inside the panel, with an
 * address bar, Back and Forward (over the panel's list of addresses, because an
 * iframe's own history is not reachable from here), Reload and "open in a new
 * tab". It starts on the address resolvePreviewUrl already knows — the project's
 * QA URL, then the URL QA actually reached for a task, then its dev URL — and
 * "Use for this project" saves what is on screen as that dev URL, which is the
 * address QA and the agents open too.
 *
 * An embedded page can refuse to be shown (`X-Frame-Options`, a CSP frame
 * ancestor, or an app that renders nothing when framed); nothing can override
 * that from here, so the panel always offers the same page in a full browser
 * instead of pretending it loaded.
 */
export default function BrowserPanel({ project, events }: { project: ProjectLike; events?: readonly PreviewEvent[] }) {
  const toast = useToast();
  const updateProject = useMutation(api.projects.update);
  const projectId = project?._id ?? null;
  const savedUrl = browsableAddress(project?.devUrl);
  // The event list arrives newest first (taskEvents.listByProject); the newest
  // successful QA check is the last match in an oldest-first list.
  const start = resolvePreviewUrl({
    qaUrl: project?.qaUrl,
    devUrl: project?.devUrl,
    events: [...(events ?? [])].reverse(),
  }).url;

  const [address, setAddress] = useState(start ?? "");
  const [trail, setTrail] = useState<Trail>(() => (start ? { visits: [start], at: 0 } : { visits: [], at: -1 }));
  const [reloads, setReloads] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const current = trail.at >= 0 ? (trail.visits[trail.at] ?? null) : null;

  // The project arrives after the first render: adopt its address until the
  // person behind the panel has navigated somewhere themselves.
  useEffect(() => {
    if (current || !start) return;
    setAddress(start);
    setTrail({ visits: [start], at: 0 });
  }, [start, current]);

  function open(next: unknown) {
    const url = browsableAddress(next);
    if (!url) {
      toast("error", "That is not a web address", "Use an http or https address, for example http://localhost:5173.");
      return;
    }
    setLoaded(false);
    setAddress(url);
    setTrail((old) => ({ visits: [...old.visits.slice(0, old.at + 1), url], at: old.at + 1 }));
  }

  function step(delta: number) {
    const next = trail.at + delta;
    if (next < 0 || next >= trail.visits.length) return;
    setLoaded(false);
    setAddress(trail.visits[next]);
    setTrail({ visits: trail.visits, at: next });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    open(address);
  }

  async function useForProject() {
    if (!projectId || !current) return;
    setSaving(true);
    try {
      await updateProject({ projectId: projectId as never, devUrl: current });
      toast("success", "Preview URL saved", "QA and the agents open this address too.");
    } catch (err) {
      toast("error", "Couldn't save the preview URL", err instanceof Error ? err.message : "Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex h-[46px] shrink-0 items-center gap-1 border-b border-line bg-panel px-2">
        <button
          type="button"
          onClick={() => step(-1)}
          disabled={trail.at <= 0}
          aria-label="Back"
          title="Back"
          className={TOOLBAR_BUTTON}
        >
          <ArrowLeft size={15} aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => step(1)}
          disabled={trail.at >= trail.visits.length - 1}
          aria-label="Forward"
          title="Forward"
          className={TOOLBAR_BUTTON}
        >
          <ArrowRight size={15} aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => {
            setLoaded(false);
            setReloads((count) => count + 1);
          }}
          disabled={!current}
          aria-label="Reload this page"
          title="Reload"
          className={TOOLBAR_BUTTON}
        >
          <RefreshCw size={14} aria-hidden="true" />
        </button>
        <form onSubmit={submit} className="flex min-w-0 flex-1 items-center gap-1.5">
          <input
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            placeholder="http://localhost:5173"
            aria-label="Browser address"
            spellCheck={false}
            autoComplete="off"
            className="min-w-0 flex-1 rounded-field border border-line bg-panel-2 px-2.5 py-1.5 font-mono text-[12px] text-ink outline-none focus-visible:border-line-strong"
          />
          <button
            type="submit"
            className="shrink-0 rounded-field bg-ink px-2.5 py-1.5 text-[12px] font-medium text-canvas transition hover:bg-ink/85"
          >
            Open
          </button>
        </form>
        {current && current !== savedUrl && projectId && (
          <button
            type="button"
            onClick={() => void useForProject()}
            disabled={saving}
            title="QA and the agents open this address too."
            className="shrink-0 rounded-field border border-line px-2 py-1.5 text-[11.5px] text-ink-2 transition hover:bg-hover hover:text-ink disabled:opacity-50"
          >
            {saving ? "Saving…" : "Use for project"}
          </button>
        )}
        {current && (
          <a
            href={current}
            target="_blank"
            rel="noreferrer noopener"
            aria-label="Open in a new tab"
            title="Open in a new tab"
            className={TOOLBAR_BUTTON}
          >
            <ExternalLink size={14} aria-hidden="true" />
          </a>
        )}
      </div>

      {current ? (
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-panel-2">
          {!loaded && (
            <p
              role="status"
              className="absolute inset-x-0 top-2 z-10 mx-auto w-fit rounded-field border border-line bg-panel px-2.5 py-1 text-[11.5px] text-ink-3"
            >
              Loading {hostOf(current)}…
            </p>
          )}
          <iframe
            key={`${current}:${reloads}`}
            src={current}
            title={`${project?.name ?? "Project"} in the browser`}
            onLoad={() => setLoaded(true)}
            className="min-h-0 w-full flex-1 border-0 bg-white"
          />
          <p className="shrink-0 border-t border-line bg-panel px-3 py-1.5 text-[11.5px] leading-4 text-ink-3">
            A blank frame means the app refuses to be embedded.{" "}
            <a href={current} target="_blank" rel="noreferrer noopener" className="underline hover:text-ink">
              Open {hostOf(current)} in a browser
            </a>
            .
          </p>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
          <Globe size={22} aria-hidden="true" className="text-ink-3" />
          <p className="text-[13px] font-medium text-ink">No preview address yet</p>
          <p className="max-w-sm text-[12.5px] leading-5 text-ink-3">
            Type the address the project&apos;s dev server prints (for example http://localhost:5173) and press Open. Use for
            project saves it, so QA and the agents open the same address.
          </p>
        </div>
      )}
    </div>
  );
}
