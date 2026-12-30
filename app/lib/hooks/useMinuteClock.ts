import { useEffect, useState } from "react";

const MINUTE_MS = 60_000;

/**
 * The time now, moved on once a minute, for words like "Synced 2 min ago"
 * that age while they are on screen. One timer per caller; a minute is the
 * finest step those words take.
 */
export function useMinuteClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), MINUTE_MS);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}
