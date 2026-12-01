
import { pickByName } from "@/lib/utils";

/** Six palette tints: a project keeps its tone by name, the palette sets the hue. */
const TONES = [
  "bg-tone-1/15 text-tone-1",
  "bg-tone-2/15 text-tone-2",
  "bg-tone-3/15 text-tone-3",
  "bg-tone-4/15 text-tone-4",
  "bg-tone-5/15 text-tone-5",
  "bg-tone-6/15 text-tone-6",
];

function projectTone(name: string): string {
  return pickByName(name, TONES);
}

/** Rail tile surfaces: the same per-project tone as the avatar, filled in. */
const TILE_TONES = [
  { idle: "bg-tone-1/10 text-tone-1 hover:bg-tone-1/20", active: "bg-tone-1/20 text-tone-1 ring-1 ring-tone-1/30" },
  { idle: "bg-tone-2/10 text-tone-2 hover:bg-tone-2/20", active: "bg-tone-2/20 text-tone-2 ring-1 ring-tone-2/30" },
  { idle: "bg-tone-3/10 text-tone-3 hover:bg-tone-3/20", active: "bg-tone-3/20 text-tone-3 ring-1 ring-tone-3/30" },
  { idle: "bg-tone-4/10 text-tone-4 hover:bg-tone-4/20", active: "bg-tone-4/20 text-tone-4 ring-1 ring-tone-4/30" },
  { idle: "bg-tone-5/10 text-tone-5 hover:bg-tone-5/20", active: "bg-tone-5/20 text-tone-5 ring-1 ring-tone-5/30" },
  { idle: "bg-tone-6/10 text-tone-6 hover:bg-tone-6/20", active: "bg-tone-6/20 text-tone-6 ring-1 ring-tone-6/30" },
] as const;

/** Same tone as the project's avatar, as a filled rail-tile surface. */
export function projectTileSurface(name: string, active: boolean): string {
  const tone = pickByName(name, TILE_TONES);
  return active ? tone.active : tone.idle;
}

/** Coloured letter tile used for projects in the sidebar and chat header. */
export default function ProjectAvatar({ name, size = 22 }: { name: string; size?: number }) {
  const initial = (name.trim().charAt(0) || "•").toUpperCase();
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center rounded-md font-semibold ${projectTone(name)}`}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.5), borderRadius: Math.round(size * 0.28) }}
    >
      {initial}
    </span>
  );
}
