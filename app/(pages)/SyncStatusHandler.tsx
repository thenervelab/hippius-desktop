"use client";

import React, { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useAtomValue } from "jotai";

import { mergeRemoteUploads, remoteUploadsAtom } from "@/app/lib/remote-upload/remoteUploadFeed";

import { useSyncSnapshot } from "../lib/hooks/useSyncSnapshot";
import { registerTauriListeners } from "../lib/utils/tauriListeners";
import SyncStatusDialog from "./SyncStatusDialog";
import { useSyncPanelVisibility } from "./useSyncPanelVisibility";

/**
 * Puts the sync status panel on screen while there is something to show.
 *
 * What counts as that is owned by Rust (`widget_visible` and `widget_state` on
 * the snapshot). The one thing decided here is when a finished sync's panel
 * leaves by itself (`useSyncPanelVisibility`). It leaves the snapshot alone,
 * so the tray and the bell still have the last activity.
 */
const SyncStatusHandler: React.FC = () => {
  const engineSnapshot = useSyncSnapshot();
  const remoteUploads = useAtomValue(remoteUploadsAtom);
  // Remote uploads are real uploads that the engine never sees, so they
  // join the same queue rather than getting a toast of their own.
  const snapshot = React.useMemo(
    () => mergeRemoteUploads(engineSnapshot, remoteUploads),
    [engineSnapshot, remoteUploads],
  );
  const { hidden, setHeld, onListClosed } = useSyncPanelVisibility(snapshot);

  // A stopped sync has nothing to report any more.
  useEffect(() => {
    const { cleanup } = registerTauriListeners([
      ["hcfs_sync_stopped", () => {
        invoke("sp_dismiss_sync_widget").catch(() => {});
      }],
    ]);

    return cleanup;
  }, []);

  if (!snapshot.widgetVisible || hidden) return null;

  return (
    <div
      className="contents"
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <SyncStatusDialog snapshot={snapshot} open={snapshot.widgetVisible} onListClosed={onListClosed} />
    </div>
  );
};

export default SyncStatusHandler;
