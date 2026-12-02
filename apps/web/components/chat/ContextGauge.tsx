/**
 * How full the thread's context is, as the composer shows it beside Send: a
 * gauge icon and the percent of the 1M-token window the thread carries
 * (lib/threadContext.ts measures it and compacts the thread at 90%). The
 * exact tokens ride in the tooltip.
 */
import { CircleGauge } from "lucide-react";
import { contextLabel, type ThreadContextUsage } from "@/lib/threadContextLabel";

export default function ContextGauge({ usage }: { usage?: ThreadContextUsage | null }) {
  const gauge = contextLabel(usage);
  if (!gauge) return null;
  return (
    <span
      title={gauge.title}
      aria-label={gauge.title}
      className={`mr-2 flex shrink-0 items-center gap-1 text-[11px] tabular-nums ${
        gauge.full ? "font-medium text-warn" : "text-ink-3"
      }`}
    >
      <CircleGauge size={12} aria-hidden="true" />
      {gauge.text}
    </span>
  );
}
