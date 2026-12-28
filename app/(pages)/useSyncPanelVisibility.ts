import { useCallback, useEffect, useRef, useState } from "react";

import { hasActionableFailures } from "../lib/sync/actionableFailures";
import type { SyncSnapshot } from "../lib/types/syncSnapshot";

/** How long the panel stays once everything is synced and nobody is using it. */
export const SETTLED_HIDE_MS = 8_000;

/**
 * Whether a sync has ended with nothing left to do: nothing moving, waiting,
 * being prepared or about to be retried.
 */
export function isSyncSettled(snapshot: SyncSnapshot): boolean {
  if (snapshot.effectiveInProgress || snapshot.widgetState === "preparing" || snapshot.retryInSecs > 0) {
    return false;
  }
  const ended =
    snapshot.effectiveCompleted || (!snapshot.isActive && snapshot.completedFiles + snapshot.failedFiles > 0);
  return ended && snapshot.files.every((file) => file.status === "completed" || file.status === "error");
}

/** A cycle with no files in it, and nothing else to say. */
function isEmptyCycle(snapshot: SyncSnapshot): boolean {
  return (
    snapshot.widgetVisible &&
    snapshot.totalFiles === 0 &&
    snapshot.files.length === 0 &&
    snapshot.retryInSecs === 0 &&
    snapshot.widgetState !== "preparing"
  );
}

/**
 * When the panel leaves by itself. It has no close button: once everything is
 * synced it goes after `SETTLED_HIDE_MS`, and comes back with the next sync.
 *
 * It never goes while anything is pending or moving, nor while the pointer or
 * the keyboard focus is in it. A sync that ended with failures stays until the
 * person has opened the list and closed it again; the bell, the tray and the
 * file's own row keep the failure after that.
 */
export function useSyncPanelVisibility(snapshot: SyncSnapshot): {
  hidden: boolean;
  /** The pointer or the focus came in or went out. */
  setHeld: (held: boolean) => void;
  /** The list was opened and closed again. */
  onListClosed: () => void;
} {
  const [hidden, setHidden] = useState(false);
  const [held, setHeld] = useState(false);
  const [seen, setSeen] = useState(false);

  // The engine also runs empty cycles, every few seconds, while Rust keeps the
  // last finished sync on the snapshot. They are not news: what was decided
  // for that sync stands.
  const last = useRef({ settled: false, failed: false, startedAt: null as number | null });
  if (!isEmptyCycle(snapshot)) {
    last.current = {
      settled: isSyncSettled(snapshot),
      failed: hasActionableFailures(snapshot),
      startedAt: snapshot.startedAt,
    };
  }
  const { settled, failed, startedAt } = last.current;

  // Anything new to show, or another session, starts over.
  useEffect(() => {
    setHidden(false);
    setSeen(false);
  }, [settled, failed, startedAt]);

  // A panel that went away under the pointer never said the pointer left.
  useEffect(() => {
    if (!snapshot.widgetVisible) setHeld(false);
  }, [snapshot.widgetVisible]);

  const leaving = snapshot.widgetVisible && settled && !held && (!failed || seen);
  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => setHidden(true), SETTLED_HIDE_MS);
    return () => window.clearTimeout(timer);
  }, [leaving, startedAt]);

  const onListClosed = useCallback(() => {
    if (settled) setSeen(true);
  }, [settled]);

  return { hidden, setHeld, onListClosed };
}
