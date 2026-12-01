/**
 * The right dock's Preview tab. Fhara's dev URL and QA screenshots already
 * exist as data; this surface shows them. An embedded host browser would need
 * a new web/worker bridge, so the preview opens in a real tab instead of
 * pretending to embed one.
 */
import { useQuery } from "@fhara/runtime/react";
import { api } from "@fhara/runtime/api";
import { ExternalLink } from "lucide-react";
import { resolvePreviewUrl } from "@/lib/previewUrl";

type Screenshot = { url: string; label?: string };

function screenshotsOf(card: unknown): Screenshot[] {
  if (!card || typeof card !== "object") return [];
  const value = card as { kind?: string; data?: { screenshots?: unknown } };
  if (value.kind !== "qa" || !Array.isArray(value.data?.screenshots)) return [];
  return value.data.screenshots.filter(
    (shot): shot is Screenshot => Boolean(shot) && typeof shot === "object" && typeof (shot as Screenshot).url === "string",
  );
}

export default function ProjectPreview({ projectId, taskId }: { projectId: string; taskId: string }) {
  const project = useQuery(api.projects.get, { projectId: projectId as never });
  const messages = useQuery(api.messages.listByTask, { taskId: taskId as never });
  const events = useQuery(api.taskEvents.listByTask, { taskId: taskId as never, limit: 500 });
  const urlLoading = project === undefined || messages === undefined || events === undefined;
  const { url, source } = urlLoading
    ? { url: null, source: null }
    : resolvePreviewUrl({ qaUrl: project?.qaUrl, devUrl: project?.devUrl, events: events ?? [] });
  const qaUrl = typeof project?.qaUrl === "string" && project.qaUrl.trim() ? project.qaUrl : null;
  const devUrl = typeof project?.devUrl === "string" && project.devUrl.trim() ? project.devUrl : null;
  const screenshots = (messages ?? []).flatMap((message) => screenshotsOf((message as { card?: unknown }).card));

  return (
    <div className="shell-scroll h-0 min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5">
      <section>
        <p className="text-caption text-ink-3">Address</p>
        {urlLoading ? (
          <p className="mt-2 text-[13px] text-ink-3">Loading preview URL…</p>
        ) : url ? (
          <>
            <a
              href={url}
              target="_blank"
              rel="noreferrer noopener"
              className="mt-2 flex items-center gap-2 rounded-field border border-line bg-panel px-3 py-2.5 text-[13px] text-ink outline-none transition hover:bg-hover focus-visible:ring-2 focus-visible:ring-ink/30"
            >
              <span className="min-w-0 flex-1 truncate">{url}</span>
              <ExternalLink size={14} className="shrink-0 text-ink-3" aria-hidden="true" />
            </a>
            <p className="mt-2 text-[12px] text-ink-3">
              {source === "task" ? "URL QA reached for this task" : source === "qa" ? "Project QA URL" : "Project dev URL"}. Preview opens in a new tab; an embedded browser needs a host-browser bridge and is not wired yet.
            </p>
          </>
        ) : (
          <p className="mt-2 text-[13px] text-ink-3">
            No preview URL for this task yet. Run QA on the running app or set a project QA/dev URL.
          </p>
        )}
      </section>
      {qaUrl && devUrl && qaUrl !== devUrl && (
        <section>
          <p className="text-caption text-ink-3">Project URLs</p>
          <ul className="mt-2 space-y-1 text-[13px] text-ink-2">
            <li className="flex gap-2"><span className="text-ink-3">QA</span><span className="min-w-0 break-all">{qaUrl}</span></li>
            <li className="flex gap-2"><span className="text-ink-3">Dev</span><span className="min-w-0 break-all">{devUrl}</span></li>
          </ul>
        </section>
      )}
      <section>
        <p className="text-caption text-ink-3">QA screenshots</p>
        {screenshots.length === 0 ? (
          <p className="mt-2 text-[13px] text-ink-3">No screenshots in this task yet. Ask QA to check the running app.</p>
        ) : (
          <div className="mt-2 grid gap-2">
            {screenshots.map((shot, index) => (
              <a key={`${shot.url}-${index}`} href={shot.url} target="_blank" rel="noreferrer noopener" className="block rounded-lg border border-line bg-panel p-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ink/30">
                <img
                  src={shot.url}
                  alt={shot.label ?? "QA screenshot"}
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  className="h-32 w-full rounded-md object-cover"
                />
                {shot.label && <span className="mt-1 block px-1 text-[12px] text-ink-2">{shot.label}</span>}
              </a>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
