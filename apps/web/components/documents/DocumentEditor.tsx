/**
 * A document's body: TipTap over the document JSON the backend stores.
 *
 * The editor owns the caret, the selection and the undo history; the page owns
 * the saved row. Every change comes back up as the JSON to save plus its plain
 * text, so the page decides when to write and the list previews a body without
 * parsing it (`documents.save`).
 */
import { EditorContent, useEditor, useEditorState, type JSONContent } from "@tiptap/react";
import type { ReactNode } from "react";
import { StarterKit } from "@tiptap/starter-kit";
import {
  Bold,
  Code,
  Heading1,
  Heading2,
  Italic,
  List,
  ListOrdered,
  Minus,
  Quote,
  Redo2,
  Strikethrough,
  Underline,
  Undo2,
} from "lucide-react";

const EMPTY_DOC: JSONContent = { type: "doc", content: [{ type: "paragraph" }] };

const TOOL =
  "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-field text-ink-3 outline-none transition hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-ink/30 aria-pressed:bg-brand-soft aria-pressed:text-brand-ink disabled:opacity-40";

const GROUP_BREAK = "h-5 w-px shrink-0 bg-line";

/** A stored body as editor content; a body that is not JSON opens as its own text. */
function parseBody(body: string): JSONContent {
  if (!body.trim()) return EMPTY_DOC;
  try {
    const parsed = JSON.parse(body) as JSONContent;
    if (!parsed || typeof parsed !== "object") return EMPTY_DOC;
    return parsed;
  } catch {
    // An imported or hand-written body that is not JSON opens as plain text, so
    // saving it back never loses what was written.
    return { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: body }] }] };
  }
}

function Tool({
  label,
  active,
  disabled,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active === undefined ? undefined : active}
      disabled={disabled}
      onClick={onClick}
      className={TOOL}
    >
      {children}
    </button>
  );
}

export default function DocumentEditor({
  body,
  onChange,
}: {
  /** The saved body of the document this editor was mounted for. */
  body: string;
  /** Every change, as the JSON to save and the same body as plain text. */
  onChange: (body: string, text: string) => void;
}) {
  const editor = useEditor({
    extensions: [StarterKit],
    content: parseBody(body),
    editorProps: {
      attributes: { class: "document-body", role: "textbox", "aria-multiline": "true", "aria-label": "Document body" },
    },
    onUpdate: ({ editor: current }) => onChange(JSON.stringify(current.getJSON()), current.getText()),
  });

  // The toolbar reads the editor's own state; without this the buttons would
  // keep the marks they had when the page last rendered.
  const state = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      bold: current.isActive("bold"),
      italic: current.isActive("italic"),
      underline: current.isActive("underline"),
      strike: current.isActive("strike"),
      code: current.isActive("code"),
      heading1: current.isActive("heading", { level: 1 }),
      heading2: current.isActive("heading", { level: 2 }),
      bulletList: current.isActive("bulletList"),
      orderedList: current.isActive("orderedList"),
      quote: current.isActive("blockquote"),
      canUndo: current.can().undo(),
      canRedo: current.can().redo(),
    }),
  });

  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-1 border-b border-line pb-2">
        <Tool label="Bold" active={state.bold} onClick={() => editor.chain().focus().toggleBold().run()}>
          <Bold size={14} aria-hidden="true" />
        </Tool>
        <Tool label="Italic" active={state.italic} onClick={() => editor.chain().focus().toggleItalic().run()}>
          <Italic size={14} aria-hidden="true" />
        </Tool>
        <Tool label="Underline" active={state.underline} onClick={() => editor.chain().focus().toggleUnderline().run()}>
          <Underline size={14} aria-hidden="true" />
        </Tool>
        <Tool label="Strikethrough" active={state.strike} onClick={() => editor.chain().focus().toggleStrike().run()}>
          <Strikethrough size={14} aria-hidden="true" />
        </Tool>
        <Tool label="Inline code" active={state.code} onClick={() => editor.chain().focus().toggleCode().run()}>
          <Code size={14} aria-hidden="true" />
        </Tool>
        <span className={GROUP_BREAK} aria-hidden="true" />
        <Tool label="Heading 1" active={state.heading1} onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}>
          <Heading1 size={14} aria-hidden="true" />
        </Tool>
        <Tool label="Heading 2" active={state.heading2} onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}>
          <Heading2 size={14} aria-hidden="true" />
        </Tool>
        <Tool label="Bulleted list" active={state.bulletList} onClick={() => editor.chain().focus().toggleBulletList().run()}>
          <List size={14} aria-hidden="true" />
        </Tool>
        <Tool label="Numbered list" active={state.orderedList} onClick={() => editor.chain().focus().toggleOrderedList().run()}>
          <ListOrdered size={14} aria-hidden="true" />
        </Tool>
        <Tool label="Quote" active={state.quote} onClick={() => editor.chain().focus().toggleBlockquote().run()}>
          <Quote size={14} aria-hidden="true" />
        </Tool>
        <Tool label="Divider" onClick={() => editor.chain().focus().setHorizontalRule().run()}>
          <Minus size={14} aria-hidden="true" />
        </Tool>
        <span className="ml-auto flex items-center gap-1">
          <Tool label="Undo" disabled={!state.canUndo} onClick={() => editor.chain().focus().undo().run()}>
            <Undo2 size={14} aria-hidden="true" />
          </Tool>
          <Tool label="Redo" disabled={!state.canRedo} onClick={() => editor.chain().focus().redo().run()}>
            <Redo2 size={14} aria-hidden="true" />
          </Tool>
        </span>
      </div>
      <EditorContent editor={editor} className="mt-3" />
    </div>
  );
}
