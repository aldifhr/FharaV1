import { Sparkles } from "lucide-react";

/** The project chat's first-run surface: a welcome card with generic examples. */
export default function ChatEmptyState() {
  const examples = [
    { command: "/task Add a short description", hint: "create a task" },
    { command: "@teammate Can you review this?", hint: "address someone" },
    { command: "/memory Save this decision", hint: "remember something" },
  ];

  return (
    <div className="mx-auto flex max-w-xl flex-col items-center gap-5 py-20 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-soft text-brand">
        <Sparkles size={20} aria-hidden="true" />
      </span>
      <div>
        <p className="text-[16px] font-medium text-ink">Start a conversation</p>
        <p className="mt-1 text-[14px] text-ink-3">Describe what you want built. Your team will answer here.</p>
      </div>
      <div className="w-full rounded-2xl border border-line bg-panel-2 p-4 text-left">
        <p className="text-caption">Try a prompt</p>
        <ul className="mt-3 space-y-2">
          {examples.map((example) => (
            <li key={example.command} className="flex flex-wrap items-baseline gap-x-2 text-[13px]">
              <code className="font-mono text-[12.5px] text-ink">{example.command}</code>
              <span className="text-ink-3">— {example.hint}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
