import { useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";

import { onTauriEvent, type TauriEventCleanup } from "@/app/lib/utils/tauriListeners";
import { SYNC_STATE_CHANGED, type SyncStateReport } from "./syncState";

/**
 * The main window's one copy of Rust's sync state: a single listener on
 * `sync_state_changed`, shared by every reader (the folder rows, the tray
 * tooltip and the Linux tray menu), started by the first and stopped with
 * the last. The tray popover keeps its own, because it listens only while it
 * is on screen (`useTrayPanelData`).
 */

let report: SyncStateReport | null = null;
const readers = new Set<() => void>();
let stopListening: TauriEventCleanup | null = null;

function publish(next: SyncStateReport) {
  report = next;
  for (const reader of readers) reader();
}

function start() {
  // An event that lands while the first read is on its way is newer than
  // that read's answer, so the answer is dropped.
  let heardEvent = false;
  stopListening = onTauriEvent<SyncStateReport>(SYNC_STATE_CHANGED, (event) => {
    heardEvent = true;
    publish(event.payload);
  });
  const cleanup = stopListening;
  void cleanup.ready.then(() =>
    invoke<SyncStateReport>("get_sync_state")
      .then((answer) => {
        if (!heardEvent && stopListening === cleanup && answer) publish(answer);
      })
      .catch((error) => console.warn("[SyncState] Failed to read the sync state:", error)),
  );
}

/** Follow the sync state; returns the function that stops following it. */
export function subscribeSyncState(reader: () => void): () => void {
  readers.add(reader);
  if (!stopListening) start();
  return () => {
    readers.delete(reader);
    if (readers.size === 0 && stopListening) {
      stopListening();
      stopListening = null;
    }
  };
}

/** The sync state now, or null before Rust has answered. */
export function getSyncStateReport(): SyncStateReport | null {
  return report;
}

/** The sync state for a component, or null before Rust has answered. */
export function useSyncStateReport(): SyncStateReport | null {
  return useSyncExternalStore(subscribeSyncState, getSyncStateReport, () => null);
}

/** Forget the shared copy. Tests only. */
export function resetSyncStateStoreForTests() {
  stopListening?.();
  stopListening = null;
  readers.clear();
  report = null;
}
