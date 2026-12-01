import { useEffect, useRef, useState } from "react";
import { AtSign, FileText, Loader2, Mic, Plus, Slash, Sparkles, Type } from "lucide-react";

/**
 * Secondary composer actions live behind one button so the default composer
 * shows only the tools needed for most messages. Every action keeps its own
 * handler; this component only groups their entry points.
 */
export default function ComposerToolsMenu({
  onAttach,
  formatOpen,
  onToggleFormat,
  onMention,
  onCommand,
  enhancing,
  canEnhance,
  onEnhance,
  speechSupported,
  listening,
  onVoice,
}: {
  onAttach: () => void;
  formatOpen: boolean;
  onToggleFormat: () => void;
  onMention: () => void;
  onCommand: () => void;
  enhancing: boolean;
  /** Only offer AI enhancement when there is a draft to enhance. */
  canEnhance: boolean;
  onEnhance: () => void;
  speechSupported: boolean;
  listening: boolean;
  onVoice: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const run = (action: () => void) => { action(); setOpen(false); };
  const item = "flex w-full items-center gap-2.5 px-3 py-2 text-left text-[13.5px] text-ink hover:bg-hover disabled:opacity-50";
  const icon = "shrink-0 text-ink-3";

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-3 outline-none transition hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-ink/30 ${open ? "bg-hover text-ink" : ""}`}
        aria-label="More composer tools"
        aria-expanded={open}
        aria-haspopup="menu"
        title="More composer tools"
        onClick={() => setOpen((value) => !value)}
      >
        <Plus size={18} />
      </button>
      {open && (
        <div role="menu" aria-label="Composer tools" className="absolute bottom-full left-0 z-30 mb-2 w-60 overflow-hidden rounded-xl border border-line bg-panel py-1 shadow-[0_12px_32px_-12px_rgba(20,20,40,0.3)]">
          <button type="button" role="menuitem" onClick={() => run(onAttach)} className={item}>
            <FileText size={15} className={icon} aria-hidden="true" /> Attach a text file
          </button>
          <button type="button" role="menuitem" aria-pressed={formatOpen} onClick={() => run(onToggleFormat)} className={item}>
            <Type size={15} className={icon} aria-hidden="true" /> {formatOpen ? "Hide formatting" : "Formatting"}
          </button>
          <button type="button" role="menuitem" onClick={() => run(onMention)} className={item}>
            <AtSign size={15} className={icon} aria-hidden="true" /> Mention an agent or a file
          </button>
          <button type="button" role="menuitem" onClick={() => run(onCommand)} className={item}>
            <Slash size={15} className={icon} aria-hidden="true" /> Commands
          </button>
          {canEnhance && (
            <button type="button" role="menuitem" disabled={enhancing} onClick={() => run(onEnhance)} className={item}>
              {enhancing ? <Loader2 size={15} className={`${icon} animate-spin`} aria-hidden="true" /> : <Sparkles size={15} className={icon} aria-hidden="true" />} Enhance prompt with AI
            </button>
          )}
          {speechSupported && (
            <button type="button" role="menuitem" onClick={() => run(onVoice)} className={item}>
              <Mic size={15} className={icon} aria-hidden="true" /> {listening ? "Stop voice input" : "Voice input"}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
