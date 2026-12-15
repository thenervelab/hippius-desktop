"use client";

import React, { useEffect, useCallback, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useAtom } from "jotai";

import SyncStatusDialog from "./SyncStatusDialog";
import { useSyncSnapshot } from "../lib/hooks/useSyncSnapshot";
import { useAtomValue } from "jotai";
import { remoteUploadsAtom, mergeRemoteUploads } from "@/app/lib/remote-upload/remoteUploadFeed";
import { registerTauriListeners } from "../lib/utils/tauriListeners";
import { syncWidgetMinimizedAtom } from "../lib/store/syncAtoms";

interface SyncStatusHandlerProps {
  /**
   * `portal` is the panel at the bottom right of the page (`SyncFilesHandler`);
   * `sidebar` is the ring above the account row, shown only while the panel is
   * closed, which brings it back. Both are mounted for the whole session and
   * share {@link syncWidgetMinimizedAtom}, so one of them is on screen.
   */
  host?: "portal" | "sidebar";
}

/**
 * Sync status handler, one per host.
 *
 * All *visibility* and latching logic is owned by Rust (via widget_visible
 * and widget_state on the snapshot); this component renders based on those
 * fields. It additionally owns one piece of pure-UI state, whether the user
 * closed the panel with the ✕ ({@link syncWidgetMinimizedAtom}): closed, the
 * status stays reachable as {@link SyncStatusMini} in the sidebar.
 */
const SyncStatusHandler: React.FC<SyncStatusHandlerProps> = ({
  host = "portal",
}) => {
  const engineSnapshot = useSyncSnapshot();
  const remoteUploads = useAtomValue(remoteUploadsAtom);
  // Remote uploads are real uploads that the engine never sees, so they
  // join the same queue rather than getting a toast of their own.
  const snapshot = React.useMemo(
    () => mergeRemoteUploads(engineSnapshot, remoteUploads),
    [engineSnapshot, remoteUploads],
  );
  const [minimized, setMinimized] = useAtom(syncWidgetMinimizedAtom);

  // Listen for sync_stopped to dismiss widget. The panel's host alone, so one
  // stop is one dismiss.
  useEffect(() => {
    if (host !== "portal") return;
    const { cleanup } = registerTauriListeners([
      ["hcfs_sync_stopped", () => {
        invoke("sp_dismiss_sync_widget").catch(() => {});
      }],
    ]);

    return cleanup;
  }, [host]);

  // The ✕ does not dismiss the widget in Rust; it swaps the panel for the
  // sidebar's ring, so the status stays reachable. Genuine teardown still
  // flows through sp_dismiss_sync_widget (the hcfs_sync_stopped listener above).
  const handleClose = useCallback(() => {
    setMinimized(true);
  }, [setMinimized]);

  const handleExpand = useCallback(() => {
    setMinimized(false);
  }, [setMinimized]);

  // A brand-new sync session (new startedAt) brings the panel back, so
  // closing it once doesn't hide every future sync.
  const previousStartedAtRef = useRef(snapshot.startedAt);
  useEffect(() => {
    if (snapshot.startedAt !== previousStartedAtRef.current) {
      previousStartedAtRef.current = snapshot.startedAt;
      // Only write when actually collapsed — an unconditional setMinimized
      // would schedule a redundant Jotai update on every session change.
      if (snapshot.startedAt !== null && minimized) {
        setMinimized(false);
      }
    }
  }, [snapshot.startedAt, minimized, setMinimized]);

  const onScreen = host === "sidebar" ? minimized : !minimized;
  if (!snapshot.widgetVisible || !onScreen) {
    return null;
  }

  return (
    <SyncStatusDialog
      snapshot={snapshot}
      open={snapshot.widgetVisible}
      minimized={minimized}
      onClose={handleClose}
      onExpand={handleExpand}
    />
  );
};

export default SyncStatusHandler;
