
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { Settings2, Trash2 } from "lucide-react";

const WIDTH = 184;
const HEIGHT = 76;
const EDGE = 8;

const itemClass =
  "flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[13px] outline-none transition-colors";

/**
 * The project tile's right-click menu: the two actions that belong to the whole
 * project rather than to the thread open inside it. It is drawn at the pointer
 * in a portal, so the rail's scroll box cannot clip it.
 */
export default function ProjectTileMenu({
  name,
  x,
  y,
  onManage,
  onDelete,
  onClose,
}: {
  name: string;
  /** Pointer position in client coordinates: where the tile was right-clicked. */
  x: number;
  y: number;
  onManage: () => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", onClose);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onClose);
    };
  }, [onClose]);

  // A tile at the window's edge would push the menu off screen.
  const left = Math.max(EDGE, Math.min(x, window.innerWidth - WIDTH - EDGE));
  const top = Math.max(EDGE, Math.min(y, window.innerHeight - HEIGHT - EDGE));

  return createPortal(
    <>
      {/* Any click outside the menu (or a second right-click) dismisses it. It
          sits above the rail's hover tooltip (z-80), which stays open under the
          pointer while the menu is up. */}
      <div
        aria-hidden="true"
        className="fixed inset-0 z-[84]"
        onMouseDown={onClose}
        onContextMenu={(event) => {
          event.preventDefault();
          onClose();
        }}
      />
      <div
        role="menu"
        aria-label={`${name} actions`}
        className="fixed z-[85] w-[184px] rounded-card border border-line bg-panel p-1 text-ink shadow-pop"
        style={{ left, top }}
      >
        <button
          type="button"
          role="menuitem"
          autoFocus
          onClick={onManage}
          className={`${itemClass} text-ink-2 hover:bg-hover hover:text-ink`}
        >
          <Settings2 size={14} strokeWidth={1.7} className="shrink-0" />
          Manage project
        </button>
        <button
          type="button"
          role="menuitem"
          onClick={onDelete}
          className={`${itemClass} text-danger hover:bg-danger/10`}
        >
          <Trash2 size={14} strokeWidth={1.7} className="shrink-0" />
          Delete project
        </button>
      </div>
    </>,
    document.body,
  );
}
