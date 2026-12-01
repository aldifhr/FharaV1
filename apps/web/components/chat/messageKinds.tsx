/** Message kinds, split out of MessageList.tsx (line budget). */
export type MessageKind = "evaluation" | "planning" | "delegation" | "design" | null;

export function messageKindOf(content: string): MessageKind {
  return /^Task (completed|finished)/.test(content) ? "evaluation" :
    /^Plan dibuat/.test(content) ? "planning" :
    /^Delegation:/.test(content) ? "delegation" :
    /^Design proposal:/.test(content) ? "design" : null;
}
