import { Suspense, useEffect, useState } from "react";
import { useMutation, useQuery } from "@fhara/runtime/react";
import { api } from "@fhara/runtime/api";
import { FilePlus2, Notebook, Trash2 } from "lucide-react";
import { Link, useRouter, useSearchParams } from "@/lib/spaRouter";
import AppShell from "@/components/shell/AppShell";
import ConfirmDialog, { type ConfirmRequest } from "@/components/ConfirmDialog";
import DocumentEditor from "@/components/documents/DocumentEditor";
import { HEADER_ACTION, PageHeader } from "@/components/ui/page-header";
import { relativeTime } from "@/lib/runFormat";
import "./documentBody.css";

type DocumentRow = { _id: string; title: string; preview: string; createdAt: number; updatedAt: number };
type StoredDocument = DocumentRow & { body: string; text: string };
/** What the page holds for the open document until Save writes it. */
type Draft = { id: string; title: string; body: string; text: string };

const PRIMARY_ACTION =
  "inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-field bg-brand px-2.5 text-[12.5px] font-medium text-brand-ink outline-none transition hover:bg-brand-hover focus-visible:ring-2 focus-visible:ring-brand/40 disabled:opacity-40";
const ICON_ACTION =
  "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-field text-ink-3 outline-none transition hover:bg-hover hover:text-danger focus-visible:ring-2 focus-visible:ring-ink/30";
const ROW =
  "block w-full rounded-card border border-transparent px-2.5 py-2 text-left outline-none transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-brand/40";
const ROW_OPEN = "border-line bg-panel";

/** Where a document's own row lives in the list: the address carries its id. */
function documentHref(documentId: string): string {
  return `/documents?doc=${encodeURIComponent(documentId)}`;
}

export default function DocumentsPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-screen items-center justify-center bg-canvas text-ink-3">
          <span className="text-[13px]">Loading documents…</span>
        </div>
      }
    >
      <DocumentsInner />
    </Suspense>
  );
}

/**
 * Documents: notes the user writes by hand, beside what the agents write in
 * their threads. The list is newest first; the document open is the one the
 * address names (`/documents?doc=…`), so a document can be linked and reloaded.
 *
 * A document is the user's own work: no agent reads it, and nothing here
 * approves, pushes or runs, so a save writes one row and nothing else.
 */
function DocumentsInner() {
  const router = useRouter();
  const params = useSearchParams();
  const openId = params.get("doc");

  const documents = useQuery(api.documents.list, {}) as DocumentRow[] | undefined;
  const open = useQuery(api.documents.get, openId ? { documentId: openId } : "skip") as StoredDocument | null | undefined;
  const createDocument = useMutation(api.documents.create);
  const saveDocument = useMutation(api.documents.save);
  const removeDocument = useMutation(api.documents.remove);

  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmRequest, setConfirmRequest] = useState<ConfirmRequest | null>(null);

  // The stored row seeds the draft once per document. A save leaves the draft
  // alone, so the row it just wrote never overwrites what is still being typed.
  useEffect(() => {
    if (!open) {
      setDraft(null);
      return;
    }
    setDraft({ id: open._id, title: open.title, body: open.body, text: open.text });
  }, [open?._id]);

  const dirty = Boolean(draft && open && (draft.title !== open.title || draft.body !== open.body));
  // The address names a document the deployment no longer has.
  const gone = openId !== null && open === null;

  const createNew = async () => {
    setBusy(true);
    setError(null);
    try {
      const documentId = (await createDocument({})) as string;
      router.push(documentHref(documentId));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not create the document");
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (!draft) return;
    setBusy(true);
    setError(null);
    try {
      await saveDocument({ documentId: draft.id, title: draft.title, body: draft.body, text: draft.text });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save the document");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!draft) return;
    setBusy(true);
    setError(null);
    try {
      await removeDocument({ documentId: draft.id });
      setConfirmRequest(null);
      setDraft(null);
      router.replace("/documents");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not delete the document");
      setConfirmRequest(null);
    } finally {
      setBusy(false);
    }
  };

  // ⌘S writes the open document, as the editor's own save shortcut.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key !== "s") return;
      event.preventDefault();
      if (dirty && !busy) void save();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dirty, busy, draft]);

  return (
    <AppShell maxWidth="max-w-[1320px]">
      <PageHeader
        eyebrow="Documents"
        title="Documents"
        meta={<p className="text-[13px] text-ink-3">Notes you write yourself. No agent reads them, and nothing here approves or pushes.</p>}
        actions={
          <button type="button" onClick={() => void createNew()} disabled={busy} className={PRIMARY_ACTION}>
            <FilePlus2 size={14} aria-hidden="true" />
            New document
          </button>
        }
      />

      {error && (
        <p className="mt-3 rounded-card border border-line bg-panel px-3 py-2 text-[12.5px] text-danger">{error}</p>
      )}

      <div className="mt-6 grid gap-5 lg:grid-cols-[248px_minmax(0,1fr)]">
        <aside className="min-w-0">
          <p className="text-caption">All documents</p>
          {documents === undefined && <p className="mt-2 text-[12.5px] text-ink-3">Loading…</p>}
          {documents && documents.length === 0 && (
            <p className="mt-2 text-[12.5px] text-ink-3">Nothing here yet. Start one with “New document”.</p>
          )}
          <div className="mt-2 grid gap-1">
            {(documents ?? []).map((row) => (
              <Link
                key={row._id}
                href={documentHref(row._id)}
                className={`${ROW} ${row._id === openId ? ROW_OPEN : ""}`.trim()}
              >
                <span className="block truncate text-[13px] font-medium text-ink">{row.title}</span>
                <span className="mt-0.5 block truncate text-[12px] text-ink-3">{row.preview || "Empty"}</span>
                <span className="mt-1 block text-[11.5px] text-ink-3">{relativeTime(row.updatedAt)}</span>
              </Link>
            ))}
          </div>
        </aside>

        <section className="min-w-0">
          {!openId && (
            <div className="rounded-card border border-line bg-panel px-6 py-12 text-center">
              <Notebook size={20} className="mx-auto text-ink-3" aria-hidden="true" />
              <p className="mt-2 text-[13px] text-ink-2">Pick a document on the left, or start a new one.</p>
            </div>
          )}

          {gone && (
            <div className="rounded-card border border-line bg-panel px-6 py-8">
              <p className="text-[13px] text-ink-2">This document no longer exists.</p>
            </div>
          )}

          {!gone && draft && open && (
            <div className="rounded-card border border-line bg-panel">
              <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
                <input
                  value={draft.title}
                  onChange={(event) =>
                    setDraft((current) => (current ? { ...current, title: event.target.value } : current))
                  }
                  aria-label="Document title"
                  placeholder="Untitled"
                  className="min-w-0 flex-1 border-0 bg-transparent text-[15px] font-semibold text-ink outline-none placeholder:text-ink-3"
                />
                <span className="shrink-0 text-[12px] text-ink-3">
                  {dirty ? "Unsaved changes" : `Saved ${relativeTime(open.updatedAt)}`}
                </span>
                <button type="button" onClick={() => void save()} disabled={!dirty || busy} className={HEADER_ACTION}>
                  Save
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setConfirmRequest({
                      title: "Delete this document?",
                      message: `“${open.title}” is removed for good.`,
                      confirmLabel: "Delete",
                    })
                  }
                  aria-label="Delete document"
                  className={ICON_ACTION}
                >
                  <Trash2 size={14} aria-hidden="true" />
                </button>
              </div>
              <div className="px-5 py-4">
                <DocumentEditor
                  key={draft.id}
                  body={open.body}
                  onChange={(body, text) => setDraft((current) => (current ? { ...current, body, text } : current))}
                />
              </div>
            </div>
          )}
        </section>
      </div>

      <ConfirmDialog
        request={confirmRequest}
        pending={busy}
        onCancel={() => setConfirmRequest(null)}
        onConfirm={() => void remove()}
      />
    </AppShell>
  );
}
