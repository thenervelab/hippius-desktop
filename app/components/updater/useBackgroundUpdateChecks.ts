"use client";

import { useEffect, useRef } from "react";

import { checkForUpdates } from "@/app/components/updater/checkForUpdates";
import { onTauriEvent } from "@/app/lib/utils/tauriListeners";

/**
 * The event Rust emits when its periodic check finds a version it has not
 * already mentioned this run. Mirrors `UPDATE_AVAILABLE_EVENT` in
 * `src-tauri/src/updates.rs`.
 */
export const UPDATE_AVAILABLE_EVENT = "update://available";

/**
 * Surface a release to an app that is already running.
 *
 * The timer lives in Rust (`spawn_background_update_checks`); this is the half
 * that shows what it finds.
 *
 * It re-runs `checkForUpdates` rather than rendering from an event payload.
 * That path already owns the whole presentation — the notification row, the
 * install plan and the dialog — so taking a shortcut here would be a second,
 * subtly different version of it. The cost is one extra manifest request an hour.
 *
 * Rust decides WHETHER to speak, and speaks once per version. Without that,
 * this would raise the dialog on every tick, for the same version, including
 * at somebody who has already dismissed it.
 */
export function useBackgroundUpdateChecks(): void {
  const running = useRef(false);

  useEffect(
    () =>
      onTauriEvent(UPDATE_AVAILABLE_EVENT, () => {
        // A check already in flight would open the dialog twice.
        if (running.current) return;
        running.current = true;
        // The check shows its own failures; the catch keeps an unexpected one
        // from becoming an unhandled rejection.
        void checkForUpdates()
          .catch(() => undefined)
          .finally(() => {
            running.current = false;
          });
      }),
    [],
  );
}
