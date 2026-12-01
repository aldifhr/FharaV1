import { Sparkles } from "lucide-react";

/** The project chat's first-run surface: a welcome card with generic examples. */
export default function ChatEmptyState() {
  const examples = [
    { command: "/task Add a short description", hint: "create a task" },
    { command: "@teammate Can you review this?", hint: "address someone" },
    { command: "/memory Save this decision", hint: "remember something" },
  ];

  return (
    <div className="mx-auto mt-10 flex max-w-[640px] flex-col items-center gap-5 rounded-[24px] border border-line bg-panel px-6 py-9 text-center shadow-card sm:mt-16 sm:px-10 sm:py-11">
      <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-soft text-brand ring-1 ring-brand/10">
        <Sparkles size={19} aria-hidden="true" />
      </span>
      <div>
        <p className="text-[21px] font-semibold tracking-[-0.03em] text-ink">What are we building?</p>
        <p className="mt-2 text-[14px] leading-6 text-ink-3">Share an idea, ask the team a question, or turn a request into a task.</p>
      </div>
      <div className="w-full rounded-2xl border border-line bg-canvas p-4 text-left sm:p-5">
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-3">A few ways to start</p>
        <ul className="mt-3 divide-y divide-line">
          {examples.map((example) => (
            <li key={example.command} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3 first:pt-0 last:pb-0">
              <code className="rounded-lg border border-line bg-panel px-2.5 py-1 font-mono text-[12px] font-medium text-ink">{example.command}</code>
              <span className="text-[13px] text-ink-3">{example.hint}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
