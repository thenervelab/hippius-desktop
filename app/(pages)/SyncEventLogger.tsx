"use client";

import { useCallback } from "react";
import { useSyncEvents } from "@/lib/hooks/useSyncEvents";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import { useSyncSnapshotListener } from "@/lib/hooks/useSyncSnapshot";
import { useRemoteUploadFeedListener } from "@/app/lib/remote-upload/useRemoteUploadFeed";
import { useDriveStatuses } from "@/lib/hooks/useDriveStatuses";
import { useServerCapabilities } from "@/lib/hooks/useServerCapabilities";
import { useChatConfig } from "@/lib/hooks/useChatConfig";
import { useUploadProcessing } from "@/lib/hooks/useUploadProcessing";
import { useCreditsExhausted } from "@/lib/hooks/useCreditsExhausted";
import { useMetadataStale } from "@/lib/hooks/useMetadataStale";
import { useMassDeleteHolds } from "@/lib/hooks/useMassDeleteHolds";
import { useEmptyRemoteDrives } from "@/lib/hooks/useEmptyRemoteDrives";
import { useSyncRecorder } from "@/lib/sync/syncEventRecorder";

/**
 * Invisible component that mounts the cross-cutting sync hooks:
 * - `useSyncEvents()` — Tauri event listeners for sync lifecycle logging.
 * - `useSyncSnapshotListener()` — push-based progress snapshots.
 * - `useDriveStatuses()` — single producer for `driveStatusesAtom`,
 *   subscribed to the per-drive Rust events. Replaces the old global
 *   per-drive status hook (replaces the deleted global engine-status hook).
 * - `useCreditsExhausted()` — writes the credits-exhausted atom on
 *   `hcfs_credits_exhausted` events; the banner reads it.
 * - `useMetadataStale()` — writes `metadataStaleLabelsAtom` on
 *   `hcfs_metadata_stale` events and clears it on `hcfs_activity_updated`,
 *   so the Files page can surface a per-drive "couldn't refresh upload
 *   dates" banner when the bounded-retry reconcile exhausts its budget.
 * - `useMassDeleteHolds()` — hydrates and updates the large-delete prompt's
 *   `massDeleteHoldsAtom` from `hcfs_mass_delete_*` events.
 * - `useEmptyRemoteDrives()` — hydrates and updates the empty-drive prompt's
 *   `emptyRemoteDrivesAtom` from `hcfs_empty_remote_*` events.
 * - `useSyncRecorder()` — dev-only, self-gated capture of the snapshot event
 *   stream into a replay fixture. No-op in production / unless armed via
 *   `localStorage["hippius:record-sync"] = "1"`.
 *
 * Must be rendered within an authenticated layout.
 */
export default function SyncEventLogger() {
  const { logout } = useWalletAuth();
  const signInAgain = useCallback(() => void logout("/login"), [logout]);
  useSyncEvents({ onSignInAgain: signInAgain });
  useUploadProcessing();
  useSyncSnapshotListener();
  // Uploads into folders this device does not sync happen outside the
  // engine, so they arrive on their own channel and are merged into the
  // widget's view by SyncStatusHandler.
  useRemoteUploadFeedListener();
  useDriveStatuses();
  useCreditsExhausted();
  useMetadataStale();
  useMassDeleteHolds();
  useEmptyRemoteDrives();
  useSyncRecorder();
  // Caches `serverCapabilitiesAtom` once per session so share UI surfaces
  // can gate themselves on `shares: true` without each surface fetching
  // separately. Cleared automatically on logout.
  useServerCapabilities();
  // Caches `chatConfigAtom` once per process so the sidebar "Chat" entry
  // and the `/chat` route gate on the same Rust-decided answer.
  useChatConfig();
  return null;
}
