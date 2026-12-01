import DicebearAvatar from "./DicebearAvatar";
import { dicebearSeedFor, isDicebearAvatarParams } from "@/lib/dicebearAvatar";

type Props = {
  name: string;
  size?: number;
  status?: "idle" | "working" | "queued" | "needs_you" | "thinking" | "reviewing" | "waiting" | "blocked" | "completed" | "failed" | string;
  /** `{ dicebear: "lorelei", seed }`; anything else falls back to the name. */
  avatarParams?: unknown;
};

const STATUS_DOT: Record<string, string> = {
  working: "bg-brand",
  thinking: "bg-brand",
  reviewing: "bg-tone-3",
  waiting: "bg-warn",
  queued: "bg-warn",
  needs_you: "bg-danger",
  failed: "bg-danger",
  idle: "bg-ink-3",
};

/**
 * Agent avatar: the saved DiceBear seed when there is one, the name as the
 * seed otherwise (so every agent has a stable face without extra state).
 */
export default function AgentAvatar({ name, size = 32, status, avatarParams }: Props) {
  const seed = isDicebearAvatarParams(avatarParams) ? avatarParams.seed : dicebearSeedFor(name);

  return (
    <span
      className={`relative inline-flex shrink-0 transition-transform ${status === "working" ? "scale-110" : ""}`}
      style={{ width: size, height: size }}
    >
      <DicebearAvatar seed={seed} name={name} size={size} className="h-full w-full" />
      {status && (
        <>
          <span
            aria-hidden="true"
            className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-panel ${STATUS_DOT[status] ?? "bg-ink-3"}`}
          />
          <span className="sr-only">{`${name}: ${String(status).replace(/_/g, " ")}`}</span>
        </>
      )}
    </span>
  );
}
