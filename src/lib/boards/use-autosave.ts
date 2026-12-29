import { useEffect, useRef } from "react";
import { BoardConflict } from "./save";

export type SaveStatus = "idle" | "saving" | "saved" | "error" | "conflict";

/**
 * Debounced save for a board. Writes only when the stored content really changed (opening a board
 * never writes), keeps saves in order, and flushes a pending change when the board is closed.
 * Returns `flush` (save now) and `isClean` (nothing here is waiting to be saved).
 */
export function useAutosave<T>(o: {
  enabled: boolean;
  deps: readonly unknown[];
  build: () => T;
  save: (payload: T) => Promise<void>;
  onStatus: (s: SaveStatus) => void;
}) {
  const latest = useRef(o);
  latest.current = o;
  const stored = useRef<string | null>(null);
  const chain = useRef<Promise<void>>(Promise.resolve());
  const mounted = useRef(true);

  const flush = useRef(() => {
    const { enabled, build } = latest.current;
    if (!enabled || stored.current === null) return;
    const payload = build();
    const json = JSON.stringify(payload);
    const before = stored.current;
    if (json === before) return;
    stored.current = json;
    const status = (s: SaveStatus) => mounted.current && latest.current.onStatus(s);
    status("saving");
    const save = latest.current.save;
    chain.current = chain.current
      .then(() => save(payload))
      .then(
        () => void (stored.current === json && status("saved")),
        (e: unknown) => {
          // Not stored: make the next change (or closing the board) try again.
          if (stored.current === json) stored.current = before;
          status(e instanceof BoardConflict ? "conflict" : "error");
        },
      );
  }).current;

  useEffect(() => {
    if (!o.enabled) return;
    if (stored.current === null) {
      stored.current = JSON.stringify(o.build());
      return;
    }
    const t = setTimeout(flush, 800);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [o.enabled, ...o.deps]);

  useEffect(() => {
    mounted.current = true;
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      mounted.current = false;
      flush();
    };
  }, [flush]);

  const isClean = useRef(() => {
    const { enabled, build } = latest.current;
    return !enabled || stored.current === null || JSON.stringify(build()) === stored.current;
  }).current;
  return { flush, isClean };
}
