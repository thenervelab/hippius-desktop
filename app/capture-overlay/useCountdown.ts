import { useCallback, useEffect, useRef, useState } from "react";

/**
 * The count before a capture is taken, and the taking itself. One capture at
 * a time: from `start` until the action settles (or `stop`), another start
 * does nothing, so a second Return while Rust is taking the capture never
 * begins another count.
 */
export function useCountdown(onRefused: (error: unknown) => void) {
  const [count, setCount] = useState<number | null>(null);
  // The count ended, or there was none: Rust closes the window when the
  // capture is done, or answers a refusal.
  const [inFlight, setInFlight] = useState(false);
  // The same two for handlers that run before the next render.
  const submitted = useRef(false);
  const taking = useRef(false);
  const waiting = useRef<(() => Promise<void>) | null>(null);

  /**
   * Take `action` after `secs`, or at once for 0. `allowed` is asked before
   * the count, so a refusal is said at once rather than after it. Answers
   * whether it began. A refusal at either step frees the next start.
   */
  const start = useCallback(
    (action: () => Promise<void>, secs: number, allowed?: () => Promise<unknown>): boolean => {
      if (submitted.current) return false;
      submitted.current = true;
      const refused = (error: unknown) => {
        submitted.current = false;
        onRefused(error);
      };
      const take = () => {
        taking.current = true;
        setInFlight(true);
        setCount(null);
        return action()
          .catch(refused)
          .finally(() => {
            taking.current = false;
            setInFlight(false);
          });
      };
      const begin = () => {
        if (secs > 0) {
          waiting.current = take;
          setCount(secs);
        } else {
          void take();
        }
      };
      if (allowed) void allowed().then(begin, refused);
      else begin();
      return true;
    },
    [onRefused],
  );

  useEffect(() => {
    if (count === null) return;
    if (count === 0) {
      const take = waiting.current;
      waiting.current = null;
      void take?.();
      return;
    }
    const t = window.setTimeout(() => setCount((c) => (c === null ? null : c - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [count]);

  /** Take it now: the count goes to its end, which the effect above acts on. */
  const skip = useCallback(() => {
    setCount((c) => (c !== null && c > 0 ? 0 : c));
  }, []);

  /** Stop a count that has not run out; answers whether there was one. */
  const stop = (): boolean => {
    if (count === null || taking.current) return false;
    waiting.current = null;
    submitted.current = false;
    setCount(null);
    return true;
  };

  /** Counting or taking, as of now rather than of the last render. */
  const isBusy = () => count !== null || taking.current;

  return { count, inFlight, start, skip, stop, isBusy };
}
