"use client";

/**
 * Mirror Rust's per-drive "metadata stale" state.
 *
 * Rust's `spawn_reconcile_timestamps` (in `sync/lifecycle.rs`) emits
 * `hcfs_metadata_stale` when its bounded-retry reconcile fails for a
 * drive — typically because the server was unreachable across all
 * attempts at drive registration. The drive itself stays usable; only
 * the "DATE UPLOADED" column may be sparse until a later sync cycle
 * backfills it.
 *
 * The banner self-clears when the same drive next emits
 * `hcfs_activity_updated`. `ACTIVITY_UPDATED` fires after any
 * successful manifest fetch (including a sync cycle's own
 * `fetch_remote_state`), so the staleness assumption inverts
 * automatically — no explicit "retry succeeded" event needed.
 *
 * Mount this hook exactly once at the protected layout root via
 * `SyncEventLogger`. It owns `metadataStaleLabelsAtom` — frontend
 * code must never mutate that atom directly.
 */

import { useEffect } from "react";
import { useSetAtom } from "jotai";
import { metadataStaleLabelsAtom } from "@/app/lib/global-atoms/unpinAtoms";
import { onTauriEvent } from "@/app/lib/utils/tauriListeners";

const METADATA_STALE = "hcfs_metadata_stale";
const ACTIVITY_UPDATED = "hcfs_activity_updated";

interface MetadataStalePayload {
  label: string;
  reason: string;
}

// Mirror of Rust's `events::LabelPayload`.
interface LabelPayload {
  label?: string;
}

export function useMetadataStale() {
  const setStale = useSetAtom(metadataStaleLabelsAtom);

  useEffect(() => {
    const stopStale = onTauriEvent<MetadataStalePayload>(METADATA_STALE, ({ payload }) => {
      setStale((prev) => new Map(prev).set(payload.label, payload.reason));
    });
    // Only the drive whose activity changed is cleared, so one drive's success
    // never hides another's warning. An event that names no drive clears them
    // all, rather than leave a warning nothing can take away.
    const stopActivity = onTauriEvent<LabelPayload>(ACTIVITY_UPDATED, ({ payload }) => {
      const label = payload?.label;
      setStale((prev) => {
        if (prev.size === 0) return prev;
        if (label === undefined) return new Map();
        if (!prev.has(label)) return prev;
        const next = new Map(prev);
        next.delete(label);
        return next;
      });
    });
    return () => {
      stopStale();
      stopActivity();
    };
  }, [setStale]);
}
