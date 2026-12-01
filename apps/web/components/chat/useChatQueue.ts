
import { useEffect, useRef, useState } from "react";

/**
 * Composed-message queue: each queued line is stored so it can be edited,
 * reordered, or dropped before dispatch. `sendAllQueued` runs them in order,
 * marking progress `queued → sending → sent|failed`; sent rows are cleared
 * after `clearDelayMs` so the user sees the success state.
 */
export type QueuedMessage = {
  id: string;
  content: string;
  status: "queued" | "sending" | "sent" | "failed";
};

const QUEUE_ADD_LIMIT = 50;

const QUEUE_STATUSES = new Set<QueuedMessage["status"]>(["queued", "sending", "sent", "failed"]);

export function appendQueuedMessage(
  items: QueuedMessage[],
  content: string,
  id: string
): { items: QueuedMessage[]; accepted: boolean } {
  const unsent = items.filter((item) => item.status !== "sent").length;
  if (unsent >= QUEUE_ADD_LIMIT) return { items, accepted: false };
  return {
    items: [...items, { id, content, status: "queued" }],
    accepted: true,
  };
}

export function loadPersistedQueue(storageKey?: string): { items: QueuedMessage[]; error?: string } {
  if (!storageKey || typeof window === "undefined") return { items: [] };
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(storageKey);
  } catch {
    return { items: [], error: "Could not read the saved project chat queue." };
  }
  if (!raw) return { items: [] };

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { items: [], error: "The saved project chat queue is unreadable." };
  }
  if (!Array.isArray(parsed)) {
    return { items: [], error: "The saved project chat queue has an invalid format." };
  }

  const rows: QueuedMessage[] = [];
  let invalidRow = false;
  for (const value of parsed) {
    if (!value || typeof value !== "object") {
      invalidRow = true;
      continue;
    }
    const row = value as Record<string, unknown>;
    if (typeof row.id !== "string" || typeof row.content !== "string") {
      invalidRow = true;
      continue;
    }
    if (!QUEUE_STATUSES.has(row.status as QueuedMessage["status"])) {
      invalidRow = true;
      continue;
    }
    // An in-flight row was interrupted by the reload; replay it as queued
    // with the same clientId so the server dedupes it instead of double-sending.
    rows.push({ id: row.id, content: row.content, status: row.status === "sending" ? "queued" : (row.status as QueuedMessage["status"]) });
  }
  return {
    items: rows,
    ...(invalidRow ? { error: "Some saved project chat queue entries could not be restored." } : {}),
  };
}

export function useChatQueue(
  send: (content: string, id: string) => Promise<unknown>,
  onError?: (message: string) => void,
  storageKey?: string,
) {
  const [initialLoad] = useState(() => loadPersistedQueue(storageKey));
  const [items, setItemsState] = useState<QueuedMessage[]>(initialLoad.items);
  const [sending, setSending] = useState(false);
  // Mirror of `items` so async callers (auto-send timers) never read a
  // stale closure.
  const itemsRef = useRef<QueuedMessage[]>(items);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const queueChangedRef = useRef(false);
  const storageWriteFailedRef = useRef(false);
  const loadErrorReportedRef = useRef(false);
  useEffect(() => {
    if (!initialLoad.error || loadErrorReportedRef.current) return;
    loadErrorReportedRef.current = true;
    onErrorRef.current?.(initialLoad.error);
  }, [initialLoad.error]);
  useEffect(() => {
    if (!storageKey || typeof window === "undefined") return;
    if (initialLoad.error && !queueChangedRef.current) return;
    try {
      window.localStorage.setItem(
        storageKey,
        JSON.stringify(items.filter((m) => m.status !== "sent")),
      );
      storageWriteFailedRef.current = false;
    } catch {
      if (!storageWriteFailedRef.current) {
        onErrorRef.current?.("The project chat queue could not be saved and may not survive a reload.");
      }
      storageWriteFailedRef.current = true;
    }
  }, [initialLoad.error, items, storageKey]);
  const sendingRef = useRef(false);
  const setItems = (update: (q: QueuedMessage[]) => QueuedMessage[]) => {
    const next = update(itemsRef.current);
    if (next === itemsRef.current) return;
    itemsRef.current = next;
    queueChangedRef.current = true;
    setItemsState(next);
  };

  const clear = () => setItems(() => []);

  const add = (content: string): boolean => {
    const result = appendQueuedMessage(itemsRef.current, content, crypto.randomUUID());
    if (!result.accepted) {
      onErrorRef.current?.("The project chat queue is full. Send or remove queued messages before adding another.");
      return false;
    }
    setItems(() => result.items);
    return true;
  };

  const remove = (id: string) => {
    setItems((q) => q.filter((m) => m.id !== id));
  };

  const move = (id: string, direction: -1 | 1) => {
    setItems((q) => {
      const idx = q.findIndex((m) => m.id === id);
      if (idx < 0) return q;
      const next = idx + direction;
      if (next < 0 || next >= q.length) return q;
      const nextq = [...q];
      [nextq[idx], nextq[next]] = [nextq[next], nextq[idx]];
      return nextq;
    });
  };

  const update = (id: string, content: string) => {
    setItems((q) => q.map((m) => (m.id === id ? { ...m, content } : m)));
  };

  /** Send pending rows in order (queued and previously failed), or only
   *  `onlyId` when given (per-row retry). Stops at the first failure. */
  const sendAll = async (clearDelayMs = 2000, onlyId?: string) => {
    if (sendingRef.current) return;
    const pending = itemsRef.current.filter(
      (m) => (m.status === "queued" || m.status === "failed") && (!onlyId || m.id === onlyId),
    );
    if (pending.length === 0) return;
    sendingRef.current = true;
    setSending(true);
    try {
      for (const item of pending) {
        // Read the latest content (the row may have been edited).
        const current = itemsRef.current.find((m) => m.id === item.id);
        if (!current) continue;
        setItems((q) => q.map((m) => (m.id === item.id ? { ...m, status: "sending" } : m)));
        try {
          await send(current.content, current.id);
          setItems((q) => q.map((m) => (m.id === item.id ? { ...m, status: "sent" } : m)));
        } catch (err) {
          setItems((q) => q.map((m) => (m.id === item.id ? { ...m, status: "failed" } : m)));
          onError?.(err instanceof Error ? err.message : "Failed to send");
          break;
        }
      }
    } finally {
      sendingRef.current = false;
      setSending(false);
      setTimeout(() => {
        setItems((q) => q.filter((m) => m.status !== "sent"));
      }, clearDelayMs);
    }
  };

  const retry = (id: string) => sendAll(2000, id);

  return { items, sending, add, remove, move, update, sendAll, retry, clear };
}

/** Auto-grow a textarea up to `maxHeight` as the draft changes. */
export function useAutoGrowRef(deps: unknown[], maxHeight = 120) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, maxHeight)}px`;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the caller passes the deps list
  }, deps);
  return ref;
}
