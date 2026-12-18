import { useCallback, useEffect, useRef, useState } from "react";
import { onTauriEvent } from "@/app/lib/utils/tauriListeners";

/**
 * Puts answers in the order they were asked for, whatever order they arrive
 * in. Call it when asking Rust for something, or when an event arrives; the
 * function it returns says, once the answer is in, whether that answer may
 * still be shown. It may not when one asked for later already is.
 */
export function answerOrder(): () => () => boolean {
  let asked = 0;
  let shown = 0;
  return () => {
    const at = ++asked;
    return () => {
      if (at < shown) return false;
      shown = at;
      return true;
    };
  };
}

/** For a state Rust numbers itself (`seq`): only a higher number is newer. */
export function hasNewerSeq(next: { seq: number }, shown: { seq: number }): boolean {
  return next.seq > shown.seq;
}

/**
 * A state Rust owns: read once, then followed through its event. An older
 * answer never replaces a newer one, so a first read that takes a while gives
 * way to an event that landed meanwhile. The order is the one the answers were
 * asked for in, or `isNewer`'s where Rust numbers the state.
 *
 * `value` is null until Rust has answered. `set` shows a state already in
 * hand; `answer` waits for a command that replies with the state, and drops
 * the reply if an event overtook it.
 */
export function useRustState<T>(
  read: () => Promise<T>,
  event: string,
  isNewer?: (next: T, shown: T) => boolean,
): { value: T | null; set: (next: T) => void; answer: (asked: Promise<T>) => Promise<void> } {
  const [value, setValue] = useState<T | null>(null);
  const [ask] = useState(answerOrder);
  const shown = useRef<T | null>(null);

  const show = useCallback(
    (next: T, isNewest: () => boolean) => {
      const keep = isNewer ? shown.current === null || isNewer(next, shown.current) : isNewest();
      if (!keep) return;
      shown.current = next;
      setValue(next);
    },
    [isNewer],
  );
  const set = useCallback((next: T) => show(next, ask()), [show, ask]);
  const answer = useCallback(
    async (asked: Promise<T>) => {
      const isNewest = ask();
      show(await asked, isNewest);
    },
    [show, ask],
  );

  useEffect(() => {
    let live = true;
    const stop = onTauriEvent<T>(event, (e) => set(e.payload));
    // Read only once the listener is up: a change between the read and a
    // listener still registering would reach neither.
    void stop.ready
      .then(() => (live ? answer(read()) : undefined))
      .catch(() => undefined);
    return () => {
      live = false;
      stop();
    };
  }, [read, event, set, answer]);

  return { value, set, answer };
}
