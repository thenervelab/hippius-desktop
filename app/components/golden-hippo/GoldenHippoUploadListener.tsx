"use client";

/**
 * A finished desktop upload reads the Golden Hippo state again: an
 * account's first file is what unlocks its gift. The web apps hear this from
 * their upload queue; the desktop uploads through its sync engine, so this
 * listens for the engine's end of cycle (`hcfs_sync_completed` with files
 * uploaded) and for a delivered screen capture (`capture_delivered`). Uploads
 * straight into a browsed drive ask for the same read themselves
 * (`useRemoteUploadActions.ts`). While the gift is locked the provider then
 * says "unlocking" and keeps reading until the server counts the file.
 *
 * Renders nothing. Mounted inside the provider; does nothing with the flag off.
 */

import { useEffect, useRef } from "react";

import { GOLDEN_HIPPO_ENABLED } from "@/lib/featureFlags";
import { useGoldenHippoUploadFinished } from "@/lib/golden-hippo/useGoldenHippo";
import { onTauriEvent } from "@/lib/utils/tauriListeners";

/** The part of the engine's `hcfs_sync_completed` payload this reads. */
export interface SyncCycleUploads {
  files_uploaded?: number;
}

/** Whether a sync cycle put at least one file on the server. */
export function cycleUploadedFiles(payload: SyncCycleUploads | null | undefined): boolean {
  const uploaded = payload?.files_uploaded;
  return typeof uploaded === "number" && uploaded > 0;
}

export default function GoldenHippoUploadListener() {
  const uploadFinished = useGoldenHippoUploadFinished();
  const latest = useRef(uploadFinished);
  latest.current = uploadFinished;

  useEffect(() => {
    if (!GOLDEN_HIPPO_ENABLED) return;
    const stopSync = onTauriEvent<SyncCycleUploads>("hcfs_sync_completed", (event) => {
      if (cycleUploadedFiles(event.payload)) latest.current();
    });
    const stopCapture = onTauriEvent("capture_delivered", () => latest.current());
    return () => {
      stopSync();
      stopCapture();
    };
  }, []);

  return null;
}
