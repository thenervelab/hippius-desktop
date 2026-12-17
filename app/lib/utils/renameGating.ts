import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { unclearDriveName } from "@/app/lib/drive/unclearDrive";
import { isCloudOnlyRow } from "@/app/lib/utils/cloudOnly";
import { remoteLabelFromSource } from "@/app/lib/utils/remoteSource";

/**
 * The drive a row was browsed from when it is not synced here, or `null`.
 *
 * Folder rows carry it in the `remote://` sentinel source and file rows in
 * `remoteDriveLabel`; this is the one place that difference is absorbed,
 * so the gate and the rename itself cannot disagree about which rows are
 * renameable.
 *
 * A file the server listed across drives (Recent files, search) names its
 * drive in `label` and has no place on this computer (`source` is empty):
 * Rust gives a file of a drive synced here its path on disk, so a file
 * without one is in a drive that is not. Its label is the drive's own,
 * which is what the server calls take; a label two drives could share is
 * made unclear before it gets here (`withClearDrives`), and such a row
 * names no drive.
 */
export function remoteDriveLabel(file: FormattedUserFile): string | null {
  const browsed = file.remoteDriveLabel ?? remoteLabelFromSource(file.source);
  if (browsed) return browsed;
  if (file.isFolder || !file.fileId || file.source || !file.label) return null;
  return unclearDriveName(file) === null ? file.label : null;
}

/**
 * Single gate for whether a row's "Rename" action is enabled. Shared by the
 * files-table menu, card view, and the right-click context menu so the three
 * surfaces can't drift.
 *
 * Rename is an on-disk operation (`rename_entry` does `fs::rename` inside the
 * drive and lets the sync engine propagate it as a server-side rename), so it
 * needs the entry to actually be on this device and at rest:
 *
 * - `!isAssigned`: still mid-upload — no settled server identity to rename.
 * - `isCloudOnlyRow`: nothing on disk to rename. A row of a drive that is
 *   not synced here is the exception, browsed or listed by the server
 *   (Recent files, search): it renames on the SERVER
 *   (`rename_remote_file`), and `remoteDriveLabel` names the drive to
 *   rename in. A pending download (a drive synced here whose copy is not
 *   down yet) stays disabled: the sync engine is about to write that path.
 * - explicit non-"synced" status: pending download / uploading / failed rows
 *   are races waiting to happen. `undefined` status (plain local listings
 *   that never set one) stays renameable.
 */
export function canRenameFile(file: FormattedUserFile): boolean {
  if (!file.isAssigned || unclearDriveName(file) !== null) return false;
  if (file.syncStatus !== undefined && file.syncStatus !== "synced") return false;
  if (isCloudOnlyRow(file)) {
    // A row inside a REMOTE drive we are browsing knows which drive it
    // came from, which is everything the server-side rename needs — so it
    // is renameable even with nothing on disk.
    //
    // Read `remoteDriveLabel`, NOT the `remote://` source: that sentinel
    // is only ever set on FOLDER rows, so keying on it offered rename on
    // a remote folder while every file inside it stayed disabled.
    //
    // A pending download never gets here (its status is not "synced"),
    // and a row whose drive is unknown or unclear names none.
    return remoteDriveLabel(file) !== null;
  }
  return true;
}

export const RENAME_DISABLED_TOOLTIP =
  "This item is still syncing. Try again when sync finishes.";

export const MOVE_DISABLED_TOOLTIP =
  "This item is still syncing. Try again when sync finishes.";
