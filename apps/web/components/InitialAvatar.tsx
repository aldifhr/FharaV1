
import { pickByName } from "@/lib/utils";
import { dicebearSeedFor, isDicebearAvatarParams } from "@/lib/dicebearAvatar";
import DicebearAvatar from "./DicebearAvatar";

/**
 * Compact initial avatar matching the workspace design language: a pastel
 * circle with the agent's initial and an optional status dot.
 */
/** Role initials map onto the six palette tints, so the accent never clashes. */
const ROLE_BG: Record<string, string> = {
  L: "bg-tone-3/15 text-tone-3",
  C: "bg-tone-4/15 text-tone-4",
  D: "bg-tone-5/15 text-tone-5",
  F: "bg-tone-1/15 text-tone-1",
  B: "bg-tone-2/15 text-tone-2",
  Q: "bg-tone-6/15 text-tone-6",
  G: "bg-tone-2/15 text-tone-2",
  S: "bg-tone-3/15 text-tone-3",
};

const COLORS = [
  "bg-tone-1/15 text-tone-1",
  "bg-tone-2/15 text-tone-2",
  "bg-tone-3/15 text-tone-3",
  "bg-tone-4/15 text-tone-4",
  "bg-tone-5/15 text-tone-5",
  "bg-tone-6/15 text-tone-6",
];

const DOT: Record<string, string> = {
  working: "bg-brand",
  idle: "bg-ink-3/50",
  queued: "bg-ink-3",
  needs_you: "bg-warn",
  waiting_on_you: "bg-warn",
  reviewing: "bg-tone-3",
  testing: "bg-tone-3",
  elsewhere: "bg-tone-3",
  waiting: "bg-warn",
};

function colorForName(name: string): string {
  const initial = (name.trim().charAt(0) || "•").toUpperCase();
  if (ROLE_BG[initial]) return ROLE_BG[initial];
  return pickByName(name, COLORS);
}

export default function InitialAvatar({
  name,
  size = 28,
  status,
  label,
  agent,
  avatarParams,
}: {
  name: string;
  /** Agents get their illustrated avatar (saved params, else derived from the name). */
  agent?: boolean;
  avatarParams?: unknown;
  size?: number;
  status?: "idle" | "working" | "queued" | "needs_you" | "reviewing" | "testing" | "waiting" | string;
  /** Decorative by default; pass a label when the avatar stands alone. */
  label?: string;
}) {
  const initial = (name.trim().charAt(0) || "•").toUpperCase();
  const illustrated = agent || avatarParams;
  if (illustrated) {
    const seed = isDicebearAvatarParams(avatarParams) ? avatarParams.seed : dicebearSeedFor(name);
    return (
      <span
        aria-hidden={label ? undefined : true}
        aria-label={label}
        role={label ? "img" : undefined}
        className="relative inline-flex shrink-0"
        style={{ width: size, height: size }}
      >
        <DicebearAvatar seed={seed} name={name} size={size} className="h-full w-full" />
        {status && (
          <span
            className={`absolute -bottom-px -right-px h-2 w-2 rounded-full ring-2 ring-panel ${DOT[status] ?? "bg-ink-3"}`}
          />
        )}
      </span>
    );
  }
  return (
    <span
      aria-hidden={label ? undefined : true}
      aria-label={label}
      role={label ? "img" : undefined}
      className={`relative inline-flex shrink-0 items-center justify-center rounded-full font-semibold ${colorForName(name)}`}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.42) }}
    >
      {initial}
      {status && (
        <span
          className={`absolute -bottom-px -right-px h-2 w-2 rounded-full ring-2 ring-panel ${DOT[status] ?? "bg-ink-3"}`}
        />
      )}
    </span>
  );
}
