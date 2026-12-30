"use client";

import { useEffect, useState } from "react";

/** What the sync panel is doing, in the steps a screen reader is told about. */
export type SyncPhase = "preparing" | "running" | "retrying" | "failed" | "done";

export function getSyncPhase(state: {
  isRetrying: boolean;
  hasFailed: boolean;
  isDone: boolean;
  isPreparing: boolean;
}): SyncPhase {
  // The same order as the panel's title (`getPanelTitle`).
  if (state.isRetrying) return "retrying";
  if (state.hasFailed) return "failed";
  if (state.isDone) return "done";
  if (state.isPreparing) return "preparing";
  return "running";
}

/**
 * Tells a screen reader, politely, when sync moves to another step
 * ("Uploading 12 files", "Uploaded 12 files", "3 files failed"). The words are
 * the panel's title at the moment the step changes; counts and percentages
 * that move within a step are not read out, or a long upload would talk
 * without end. Nothing is drawn.
 */
export default function SyncAnnouncer({ phase, text }: { phase: SyncPhase; text: string }) {
  const [said, setSaid] = useState("");

  // Set after mount, not rendered at once: a live region only speaks a change
  // to its content, so the first step needs a render with the region empty.
  useEffect(() => {
    setSaid(text);
    // Only a new step speaks; the text at that moment is what is said.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  return (
    <div role="status" aria-live="polite" aria-atomic="true" className="sr-only" data-testid="sync-announcer">
      {said}
    </div>
  );
}
