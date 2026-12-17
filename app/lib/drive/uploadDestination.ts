// Where files dropped outside a drive go: the person picks a drive and a
// folder in it, online or synced here, and the files are uploaded there.
// The commands are the ones the Upload buttons already run (`add_files`,
// `add_folder` for a drive synced here; the remote uploads otherwise), so a
// drop and a button cannot differ in what they do or say.

import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { toast } from "sonner";

import type { MoveDestination } from "@/app/lib/drive-move/driveMoves";
import { isNotReady, isValidationError, tauriErrorDetail } from "@/app/lib/utils/dispatchTauriError";
import { errorMessage } from "@/app/lib/utils/errorUtils";
import { UPLOAD_PROCESSING_TOAST_ID } from "@/lib/hooks/useUploadProcessing";
import { getLastBrowseDirectory, saveLastBrowseDirectory } from "@/lib/utils/userPreferencesDb";

/**
 * Every drive this account can add files to, synced here or not, its own and
 * the ones shared with it that it can write to. Rust lists them for Move to
 * another drive; with no drive to leave out, that is every one.
 */
export function listUploadDestinations(accountId: string): Promise<MoveDestination[]> {
  return invoke<MoveDestination[]>("list_move_destinations", { accountId, currentLabel: null });
}

/**
 * Pure: the drive the picker opens on. The account's own drive synced here
 * first (where an Upload button would put the files), then its own online
 * drive, then whatever there is.
 */
export function startingDrive(drives: readonly MoveDestination[]): MoveDestination | null {
  return (
    drives.find((d) => !d.shared && !d.remote) ??
    drives.find((d) => !d.shared) ??
    drives[0] ??
    null
  );
}

/**
 * The files, or the one folder, to upload, from the system's own dialog,
 * opened where the last one was left. Null when it was closed.
 */
export async function chooseLocalPaths(kind: "files" | "folder"): Promise<string[] | null> {
  const defaultPath = await getLastBrowseDirectory();
  const picked = await open(
    kind === "files" ? { multiple: true, directory: false, defaultPath } : { multiple: false, directory: true, defaultPath },
  );
  if (picked === null) return null;
  const paths = (Array.isArray(picked) ? picked : [picked]).filter(Boolean);
  if (paths.length === 0) return null;
  void saveLastBrowseDirectory(paths[0], kind === "files");
  return paths;
}

interface SyncedUpload {
  /** The drive's folder on this computer. */
  syncPath: string;
  /** The folder inside the drive, relative to its root; empty for the root. */
  subfolder: string;
  /** The plan has no room: the same dialog as every other refusal. */
  onStorageFull: () => void;
  onUploaded?: () => void;
}

/**
 * Copy dropped files into a folder of a drive synced here; the sync uploads
 * them. Toasts as the Upload File dialog does: one that stays until the
 * upload starts (`useUploadProcessing` puts it away), a warning naming what
 * could not be added, Rust's reason when it refused.
 */
export async function addFilesToSyncedDrive({
  syncPath,
  subfolder,
  paths,
  onStorageFull,
  onUploaded,
}: SyncedUpload & { paths: string[] }): Promise<void> {
  const what = paths.length === 1 ? "1 file" : `${paths.length} files`;
  toast.loading(`Adding ${what} to sync folder…`, {
    id: UPLOAD_PROCESSING_TOAST_ID,
    closeButton: true,
    duration: Infinity,
  });
  try {
    const result = await invoke<{ added: string[]; failed: Array<{ name: string; error: string }> }>("add_files", {
      syncPath,
      filePaths: paths,
      subfolder: subfolder || null,
      // Loose files, priced as a file upload.
      forFolder: false,
    });
    if (result.failed.length > 0) {
      const failedNames = result.failed.map((f) => `${f.name}: ${f.error}`).join("; ");
      toast.warning(`${result.added.length} added, ${result.failed.length} failed: ${failedNames}`, {
        id: UPLOAD_PROCESSING_TOAST_ID,
        duration: 6000,
        closeButton: true,
      });
    }
    if (result.added.length > 0) onUploaded?.();
  } catch (err) {
    if (isNotReady(err, "STORAGE_LIMIT_REACHED")) {
      toast.dismiss(UPLOAD_PROCESSING_TOAST_ID);
      onStorageFull();
      return;
    }
    const reason = isValidationError(err) ? tauriErrorDetail(err) : "";
    toast.error(`Failed to add ${what}`, {
      id: UPLOAD_PROCESSING_TOAST_ID,
      closeButton: true,
      ...(reason ? { description: reason } : {}),
    });
  }
}

/** Copy a dropped folder into a folder of a drive synced here, as Upload Folder does. */
export async function addFolderToSyncedDrive({
  syncPath,
  subfolder,
  folderPath,
  onStorageFull,
  onUploaded,
}: SyncedUpload & { folderPath: string }): Promise<void> {
  try {
    const result = await invoke<{ name: string; skippedHidden: number }>("add_folder", {
      syncPath,
      folderPath,
      subfolder: subfolder || null,
    });
    toast.success("Folder added. Your sync will start soon.", { duration: 4000, closeButton: true });
    if (result.skippedHidden > 0) {
      toast.warning(
        result.skippedHidden === 1
          ? "1 hidden item was not synced."
          : `${result.skippedHidden} hidden items were not synced.`,
      );
    }
    onUploaded?.();
  } catch (err) {
    if (isNotReady(err, "STORAGE_LIMIT_REACHED")) {
      onStorageFull();
      return;
    }
    toast.error(`Failed to upload folder: ${errorMessage(err)}`);
  }
}
