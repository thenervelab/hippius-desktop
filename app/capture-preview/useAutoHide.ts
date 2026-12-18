import { useEffect, useLayoutEffect, useState } from "react";
import { dismissCapturePreview } from "@/app/lib/tauri/capture";
import { nextCountdown, timeLeft, type Countdown } from "./autoHide";
import { AUTO_HIDE_MS } from "./previewCard";

/**
 * Slides a settled card away after `AUTO_HIDE_MS`, and answers the countdown
 * for the timer bar. While `held` the countdown stands still, and letting go
 * runs it on with the time it had left (`autoHide.ts`).
 */
export function useAutoHide(cardId: number, settled: boolean, held: boolean): Countdown | null {
  const [countdown, setCountdown] = useState<Countdown | null>(null);
  const countingFor = settled ? cardId : null;

  // Before paint, so the timer bar is never drawn a frame behind the hold.
  useLayoutEffect(() => {
    setCountdown((previous) => nextCountdown(previous, countingFor, held, AUTO_HIDE_MS, performance.now()));
  }, [countingFor, held]);

  useEffect(() => {
    if (!countdown || countdown.runningSince === null) return;
    const id = countdown.cardId;
    const t = window.setTimeout(
      () => void dismissCapturePreview(id).catch(() => undefined),
      timeLeft(countdown, performance.now()),
    );
    return () => window.clearTimeout(t);
  }, [countdown]);

  return countdown;
}
