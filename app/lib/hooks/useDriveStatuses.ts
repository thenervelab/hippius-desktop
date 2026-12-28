"use client";

/**
 * Keeps `driveStatusesAtom` in step with Rust. This hook is the **only**
 * producer for it: nothing else may write to the atom.
 *
 * It follows `hcfs_drive_status_changed` (one drive went active or paused, or
 * was added) and `hcfs_drive_removed`, and reads `get_all_drive_statuses` once
 * for the drives that are already there.
 *
 * Mount it once, at the protected layout root, beside the other listeners. It
 * also sets `driveStatusesLoadedAtom` after the first read, so a page can tell
 * "still loading" from "no drives".
 */

import { useEffect } from "react";
import { useSetAtom } from "jotai";
import { invoke } from "@tauri-apps/api/core";
import {
  driveStatusesAtom,
  driveStatusesLoadedAtom,
  type DriveEntry,
  type DriveStatus,
  type DriveStatusEntry,
} from "@/app/lib/global-atoms/unpinAtoms";
import { registerTauriListeners } from "@/app/lib/utils/tauriListeners";

const DRIVE_STATUS_CHANGED = "hcfs_drive_status_changed";
const DRIVE_REMOVED = "hcfs_drive_removed";

interface DriveStatusChangedPayload {
  label: string;
  folderName: string;
  path: string;
  status: DriveStatus;
}

interface DriveRemovedPayload {
  label: string;
}

export function useDriveStatuses() {
  const setDriveStatuses = useSetAtom(driveStatusesAtom);
  const setLoaded = useSetAtom(driveStatusesLoadedAtom);

  useEffect(() => {
    let cancelled = false;
    // What the events said while the first read was on its way (null: the
    // drive was removed). They are newer than its answer, so they win.
    const heard = new Map<string, DriveEntry | null>();

    const apply = (label: string, entry: DriveEntry | null) => {
      if (cancelled) return;
      heard.set(label, entry);
      setDriveStatuses((prev) => {
        if (entry === null && !prev.has(label)) return prev;
        const next = new Map(prev);
        if (entry === null) next.delete(label);
        else next.set(label, entry);
        return next;
      });
    };

    const { cleanup, ready } = registerTauriListeners([
      [
        DRIVE_STATUS_CHANGED,
        (event) => {
          const { label, folderName, path, status } = event.payload as DriveStatusChangedPayload;
          apply(label, { folderName, path, status });
        },
      ],
      [DRIVE_REMOVED, (event) => apply((event.payload as DriveRemovedPayload).label, null)],
    ]);

    // Listen first, then read: a change in between would otherwise be lost.
    void ready.then(async () => {
      if (cancelled) return;
      try {
        // One entry for each drive of the account; empty when signed out.
        const entries = await invoke<DriveStatusEntry[]>("get_all_drive_statuses");
        if (cancelled) return;
        const next = new Map<string, DriveEntry>();
        for (const { label, folderName, path, status } of entries) {
          next.set(label, { folderName, path, status });
        }
        for (const [label, entry] of heard) {
          if (entry === null) next.delete(label);
          else next.set(label, entry);
        }
        setDriveStatuses(next);
      } catch (err) {
        // The next event fills the map; `loaded` still flips, so nothing waits
        // for ever.
        console.warn("[useDriveStatuses] initial fetch failed:", err);
      } finally {
        if (!cancelled) setLoaded(true);
      }
    });

    return () => {
      cancelled = true;
      cleanup();
    };
  }, [setDriveStatuses, setLoaded]);
}
