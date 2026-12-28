import { useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useAtomValue, useSetAtom } from "jotai";
import {
  refreshUnreadCountAtom,
  enabledNotificationTypesAtom,
  refreshEnabledTypesAtom,
} from "@/components/page-sections/notifications/notificationStore";
import { useWalletAuth } from "@/lib/wallet-auth-context";
import { MASS_DELETE_EVENTS } from "@/app/lib/tauri/massDelete";
import { CANCELLED_SHARE_LINK_LIVE_NOTIFY } from "@/app/lib/tauri/shares";
import { EMPTY_REMOTE_EVENTS } from "@/app/lib/tauri/emptyRemote";
import { onTauriEvent } from "@/app/lib/utils/tauriListeners";
import { errorMessage } from "@/app/lib/utils/errorUtils";
import { driveStatusesAtom, type DriveEntry } from "@/app/lib/global-atoms/unpinAtoms";

/**
 * Events Rust sends after saving a Files notification itself: the held
 * large delete ("Large Delete Paused"), the unplugged drive folder
 * ("Drive Disconnected"), the cancelled share whose link stayed live
 * ("Link Still Active") and the refused empty listing ("Drive Empty on
 * Hippius"). Only the bell refreshes, so the payload is unread.
 */
const RUST_SAVED_NOTIFICATION_EVENTS = [
  MASS_DELETE_EVENTS.heldNotify,
  "hcfs_drive_disconnected_notify",
  CANCELLED_SHARE_LINK_LIVE_NOTIFY,
  EMPTY_REMOTE_EVENTS.notify,
] as const;

/**
 * How long finished cycles are collected before one notification is made. One
 * action often takes several cycles (a first scan finds 2 files, the next 84),
 * and several drives can finish together.
 */
const SYNC_NOTIFICATION_AGGREGATION_MS = 10_000;

/**
 * How many file names are kept for one notification, the same as Rust's
 * `MAX_NOTIFICATION_FILES`. The counts are kept apart and stay exact.
 */
const MAX_PENDING_NOTIFICATION_FILES = 200;

/** Serialisable summary of a synced file stored inside releaseNotes JSON. */
export interface SyncedFileDetail {
  fileName: string;
  totalBytes: number;
  action: string;
  /**
   * A remote delete that went to Trash. Rust sets it only when every remote
   * delete of the cycle went there; absent otherwise and on older rows.
   */
  trashed?: boolean;
}

interface SyncOutcome {
  label?: string;
  files_uploaded: number;
  files_downloaded: number;
  files_deleted_locally: number;
  files_deleted_remotely: number;
  /** How many of `files_deleted_remotely` went to Trash. */
  files_trashed_remotely?: number;
  /** The cycle's files, from Rust's own session. The sync snapshot holds fewer. */
  files?: SyncedFileDetail[];
}

interface SyncError {
  label?: string;
  error: string;
}

/** Payload of `hcfs_folder_recovered` — Rust's `events::LabelPayload`. */
interface FolderRecovered {
  label?: string;
}

/** What the finished cycles add up to. `counts` is Rust's `SyncCycleCounts`. */
function emptyBatch() {
  return {
    counts: { uploaded: 0, downloaded: 0, deletedLocally: 0, deletedRemotely: 0, trashedRemotely: 0 },
    files: [] as SyncedFileDetail[],
  };
}

/**
 * How a notification names the folder an event is about: its name as the
 * folder list shows it ("Photos"), never the sync label the event carries
 * (an internal id) and never a made-up "default". `null` when the folder is
 * not known here, and the sentence says "a folder" instead.
 */
export function folderNameFor(
  label: string | undefined,
  drives: ReadonlyMap<string, DriveEntry>,
): string | null {
  if (!label) return null;
  return drives.get(label)?.folderName?.trim() || null;
}

/** "Couldn't sync “Photos”: …", or "Couldn't sync a folder: …". */
export function syncFailedDescription(name: string | null, error: string): string {
  const what = name ? `\u201c${name}\u201d` : "a folder";
  return `Couldn't sync ${what}: ${error}`;
}

/** The folder came back from this computer after it was missing on the server. */
export function folderRestoredDescription(name: string | null): string {
  const what = name ? `\u201c${name}\u201d` : "A folder";
  return `${what} was missing on the server, so Hippius restored it from this device. Its files are being uploaded again.`;
}

/** One Files notification through Rust, then the bell. */
async function createSyncNotification(
  args: {
    userAddress: string;
    fileDetailsJson: string;
    outcome: "success" | "error" | "folder_restored";
    description?: string;
    counts?: ReturnType<typeof emptyBatch>["counts"];
  },
  refreshUnread: () => Promise<void> | void,
): Promise<void> {
  try {
    await invoke("create_sync_notification", args);
    await refreshUnread();
  } catch (err) {
    console.warn("[FilesNotification] Failed to save a notification:", errorMessage(err));
  }
}

export function useFilesNotification() {
  const refreshUnread = useSetAtom(refreshUnreadCountAtom);
  const refreshEnabledTypes = useSetAtom(refreshEnabledTypesAtom);
  const { polkadotAddress, oauthSession } = useWalletAuth();
  const userAddress = oauthSession?.substrateAddress || polkadotAddress;
  const areFilesNotificationsEnabled = useAtomValue(enabledNotificationTypesAtom).includes("Files");
  // Read when an event lands, not a dependency: the listeners below must not
  // be torn down and re-added each time a folder's status changes.
  const drives = useAtomValue(driveStatusesAtom);
  const drivesRef = useRef(drives);
  drivesRef.current = drives;

  // Rust saves these Files rows itself (for the account they belong to,
  // respecting that account's Files toggle) and then sends the event; all
  // that is left here is the bell. Always on: a held delete or a
  // disconnected drive often comes from the first cycle after launch,
  // before the wallet has restored the account or the enabled types have
  // loaded, and a cancelled share's live-link row comes after its modal
  // has closed.
  useEffect(() => {
    const stops = RUST_SAVED_NOTIFICATION_EVENTS.map((event) =>
      onTauriEvent(event, () => void refreshUnread()),
    );
    return () => stops.forEach((stop) => stop());
  }, [refreshUnread]);

  useEffect(() => {
    if (!areFilesNotificationsEnabled || !polkadotAddress || !userAddress) return;

    // Kept inside the effect, so what one account synced is never counted in
    // the next account's notification.
    let batch = emptyBatch();
    let timer: ReturnType<typeof setTimeout> | null = null;

    const flush = () => {
      timer = null;
      const { counts, files } = batch;
      batch = emptyBatch();
      // Rust writes the title and the description from the counts, which can
      // be larger than the list of names.
      void createSyncNotification(
        {
          userAddress,
          fileDetailsJson: files.length > 0 ? JSON.stringify(files) : "",
          outcome: "success",
          counts,
        },
        refreshUnread,
      );
    };

    const stops = [
      onTauriEvent<SyncOutcome>("hcfs_sync_completed", ({ payload: o }) => {
        const total =
          o.files_uploaded + o.files_downloaded + o.files_deleted_locally + o.files_deleted_remotely;
        if (total === 0) return;

        batch.counts.uploaded += o.files_uploaded;
        batch.counts.downloaded += o.files_downloaded;
        batch.counts.deletedLocally += o.files_deleted_locally;
        batch.counts.deletedRemotely += o.files_deleted_remotely;
        batch.counts.trashedRemotely += o.files_trashed_remotely ?? 0;
        batch.files = [...batch.files, ...(o.files ?? [])].slice(0, MAX_PENDING_NOTIFICATION_FILES);

        // Every finished cycle, of any drive, starts the wait again.
        if (timer) clearTimeout(timer);
        timer = setTimeout(flush, SYNC_NOTIFICATION_AGGREGATION_MS);
      }),
      // Rust sends this once for an outage that lasts, never for a single
      // failed cycle (`sync::error_notify`). The plain `hcfs_sync_error`
      // comes with every retry.
      onTauriEvent<SyncError>("hcfs_sync_failed_notify", ({ payload }) => {
        void createSyncNotification(
          {
            userAddress,
            description: syncFailedDescription(
              folderNameFor(payload.label, drivesRef.current),
              payload.error,
            ),
            fileDetailsJson: "",
            outcome: "error",
          },
          refreshUnread,
        );
      }),
      // The folder was missing on the server and this computer put it back, so
      // all of it uploads again. Rust sends it once, for a drive that had
      // synced before (`sync::folder_restore_notify`).
      onTauriEvent<FolderRecovered>("hcfs_folder_restored_notify", ({ payload }) => {
        void createSyncNotification(
          {
            userAddress,
            description: folderRestoredDescription(folderNameFor(payload.label, drivesRef.current)),
            fileDetailsJson: "",
            outcome: "folder_restored",
          },
          refreshUnread,
        );
      }),
    ];

    return () => {
      stops.forEach((stop) => stop());
      if (timer) clearTimeout(timer);
    };
  }, [areFilesNotificationsEnabled, polkadotAddress, userAddress, refreshUnread]);

  useEffect(() => {
    refreshEnabledTypes();
  }, [refreshEnabledTypes]);
}
