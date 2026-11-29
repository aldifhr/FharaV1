
import { pickByName } from "@/lib/utils";

const TONES = [
  "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
  "bg-teal-100 text-teal-800 dark:bg-teal-500/15 dark:text-teal-300",
  "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
  "bg-lime-100 text-lime-800 dark:bg-lime-500/15 dark:text-lime-300",
  "bg-orange-100 text-orange-800 dark:bg-orange-500/15 dark:text-orange-300",
  "bg-stone-200 text-stone-700 dark:bg-stone-500/15 dark:text-stone-300",
];

function projectTone(name: string): string {
  return pickByName(name, TONES);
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
