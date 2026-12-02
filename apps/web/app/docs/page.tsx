import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, FileText } from "lucide-react";
import { Streamdown } from "streamdown";
import { code } from "@streamdown/code";
import "streamdown/styles.css";
import AppShell from "@/components/shell/AppShell";
import { HEADER_ACTION, PageHeader } from "@/components/ui/page-header";
import { unlinkUnreachableLinks } from "@/lib/docsMarkdown";
import { repoDocById, repoDocGroups } from "@/lib/repoDocs";
import { useRouter, useSearchParams } from "@/lib/spaRouter";

/** Copy the whole document; the label turns into a check for a moment. */
function CopyDocButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1200);
    } catch {
      setCopied(false);
    }
  };
  return (
    <button
      type="button"
      onClick={() => void copy()}
      disabled={!text}
      className={HEADER_ACTION}
      title={copied ? "Copied" : "Copy this document"}
    >
      {copied ? <Check size={13} className="text-ok" aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

/**
 * The text of the document on screen, read through /api/repo-docs. A slower
 * answer for a document the user already left is dropped, so the page never
 * shows one document's title over another's words.
 */
function useRepoDocText(id: string, reload: number): { text: string; error: string } {
  const [doc, setDoc] = useState<{ id: string; text: string } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false;
    setError("");
    fetch(`/api/repo-docs?id=${encodeURIComponent(id)}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as { text: string };
      })
      .then((data) => {
        if (!cancelled) setDoc({ id, text: data.text });
      })
      .catch((err) => {
        if (cancelled) return;
        setDoc(null);
        setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [id, reload]);
  return { text: doc?.id === id ? doc.text : "", error };
}

/**
 * Docs: the repository's own Markdown, in the app. The gap studies, the read me
 * and the repository guidance live at the checkout's root and are invisible from
 * the UI otherwise, so they get one read-only page: the list on the left, the
 * document on the right, read from the files through /api/repo-docs and rendered
 * as Markdown, so headings, lists and the comparison tables read as headings,
 * lists and tables instead of as raw `#` and `|` characters.
 *
 * The document on screen is `?doc=<id>` in the URL: a document can be linked and
 * reloaded, and Back steps through the documents the user opened instead of
 * leaving the page. The page itself scrolls, so a long document is never cut off
 * inside a fixed-height pane.
 */
export default function DocsPage() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const [reload, setReload] = useState(0);
  const doc = repoDocById(searchParams.get("doc"));
  const { text, error } = useRepoDocText(doc.id, reload);
  // A `.MD` at the checkout's root links its own files, which the app cannot
  // open; the text keeps those paths instead of a "[blocked]" badge.
  const body = useMemo(() => unlinkUnreachableLinks(text), [text]);
  const groups = repoDocGroups();
  // The default document keeps a bare /docs; another one is a push so Back walks
  // the documents in the order they were opened.
  const showDoc = (next: string) =>
    router.push(next === doc.id ? "/docs" : `/docs?doc=${encodeURIComponent(next)}`);

  return (
    <AppShell>
      <PageHeader
        eyebrow="Repository"
        title="Docs"
        leading={
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-field border border-line bg-panel text-ink-2">
            <FileText size={17} />
          </span>
        }
        meta={
          <p className="text-[13.5px] text-ink-2">
            The checkout&rsquo;s own Markdown, read from the files: gap studies, the read me, the repository guidance and
            the test prompts.
          </p>
        }
        actions={<CopyDocButton text={text} />}
      />

      <div className="mt-6 grid gap-4 pb-8 lg:grid-cols-[minmax(0,250px)_minmax(0,1fr)]">
        <nav aria-label="Documents" className="overflow-hidden rounded-2xl border border-line bg-panel shadow-card lg:self-start">
          {groups.map((group) => (
            <div key={group.group}>
              <p className="border-b border-line px-4 py-2.5 text-caption">{group.group}</p>
              <ul className="divide-y divide-line">
                {group.docs.map((entry) => {
                  const active = entry.id === doc.id;
                  return (
                    <li key={entry.id}>
                      <a
                        href={entry.id === doc.id ? "/docs" : `/docs?doc=${encodeURIComponent(entry.id)}`}
                        onClick={(event) => {
                          // A plain link, so the document can be opened in a new
                          // tab or its address copied; a plain click stays in
                          // the app.
                          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
                          event.preventDefault();
                          showDoc(entry.id);
                        }}
                        aria-current={active ? "page" : undefined}
                        className={`block w-full min-w-0 px-4 py-3 text-left no-underline outline-none transition-colors hover:bg-inset/60 focus-visible:ring-2 focus-visible:ring-ink/30 ${active ? "bg-inset/60" : ""}`}
                      >
                        <span className={`block truncate text-[13.5px] ${active ? "font-medium text-ink" : "text-ink-2"}`}>
                          {entry.title}
                        </span>
                        <span className="mt-0.5 block truncate font-mono text-[11.5px] text-ink-3">{entry.file}</span>
                      </a>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        <section aria-label={doc.title} className="min-w-0 overflow-clip rounded-2xl border border-line bg-panel shadow-card">
          <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-inset text-ink-3">
              <FileText size={14} aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-[13.5px] font-medium text-ink">{doc.title}</h2>
              <p className="mt-0.5 truncate text-[12px] text-ink-3">{doc.description}</p>
            </div>
            <span className="ml-auto shrink-0 font-mono text-[11.5px] text-ink-3">{doc.file}</span>
          </div>

          {error ? (
            <div className="flex flex-col items-center px-5 py-10 text-center">
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-inset text-ink-3">
                <FileText size={18} />
              </span>
              <p className="mt-4 text-[13.5px] text-ink-2">
                Couldn&rsquo;t read {doc.file} ({error}).
              </p>
              <button type="button" onClick={() => setReload((value) => value + 1)} className={`${HEADER_ACTION} mt-4`}>
                Read it again
              </button>
            </div>
          ) : text ? (
            // The page scrolls, not a pane inside the card, so a long document
            // is never cut off at the card's edge; a wide table scrolls inside
            // its own box instead, at its full height.
            <div className="markdown-body min-h-[240px] px-5 py-4 text-[13.5px] leading-[1.7] text-ink-2">
              <Streamdown mode="static" plugins={{ code }} tableMaxHeight={0}>
                {body}
              </Streamdown>
            </div>
          ) : (
            <div className="min-h-[240px] space-y-2 px-4 py-4" aria-label="Loading document">
              {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((line) => (
                <div
                  key={line}
                  className={`h-3 rounded bg-hover ${line % 4 === 3 ? "w-2/3" : line % 3 === 0 ? "w-5/6" : "w-full"}`}
                />
              ))}
            </div>
          )}
        </section>
      </div>
    </AppShell>
  );
}
