/**
 * The two upload affordances — and the one rule that decides whether they
 * are offered.
 *
 * Both actions upload something that already exists on disk. Neither
 * creates anything, which is why the labels say Upload: "+ New Folder"
 * read as "make me a folder", a feature the desktop app does not have,
 * and "+ Add Files" was a third wording for the same idea.
 *
 * Labels live here rather than at each call site because there are five
 * surfaces (page header, header's disabled fallback, right-click menu,
 * the button component's own title, and the upload dialogs) and they had
 * drifted into four different strings.
 */

import { cn } from "@/lib/utils";

export const UPLOAD_FILE_LABEL = "Upload files";
export const UPLOAD_FOLDER_LABEL = "Upload folder";

/** The line under an upload dialog's title: where it goes, when that is settled, and that it is private. */
export function uploadDescription(folderName: string | null): string {
  return folderName
    ? `Goes to ${folderName}, encrypted on this computer first.`
    : "Encrypted on this computer before it is uploaded.";
}

// Figma white pill style of a toolbar's secondary actions (Capture). Here
// rather than in DriveHeader so a toolbar control in its own file can use it
// without importing the header.
export const SECONDARY_PILL_CLASSES = cn(
  "h-[30px] gap-1.5 px-3 py-2 rounded-[6px]",
  "bg-drive-raised border border-drive-chip-border text-drive-text-menu shadow-raised",
  "font-geist text-[14px] font-medium tracking-[-0.28px] leading-[1.109]",
  "hover:bg-drive-row-active",
);


/**
 * Registering a local folder for ongoing sync is NOT an upload — it sets
 * up a two-way relationship rather than sending a copy once. It keeps its
 * own wording so it cannot be mistaken for the buttons above.
 */
export const SYNC_FOLDER_LABEL = "Sync a folder";

/**
 * What Sync a folder does, in one line, for its tooltip: a folder that is kept
 * up to date from then on, where Upload Folder copies its contents in once.
 * Picking the wrong one is only discovered later, when the copy silently fails
 * to track changes.
 */
export const SYNC_FOLDER_HINT =
  "Sets up a folder on this computer as a drive, kept up to date from now on.";

/** Whether an upload affordance is offered, and in what state. */
export type UploadActionState = "hidden" | "enabled";

export interface UploadActionGates {
  /** A server-only view: there is no local folder to drop into, so an
   *  upload here would land somewhere else and read as data loss. */
  hideUploads: boolean;
  /** The active drive has no sync path resolved yet. */
  isSyncPathEmpty: boolean;
  /**
   * The viewer may not write to the drive on screen -- a Viewer on a drive
   * somebody shared with them.
   *
   * Hidden rather than disabled. A disabled upload button says "not now";
   * the truthful statement is that this drive is not theirs to add to, and
   * the role badge beside the breadcrumb already says so. The server refuses
   * the write regardless, so offering it only moves the refusal to a sync
   * error far from the button that caused it.
   */
  isReadOnlyDrive?: boolean;
}

/**
 * One rule for both buttons.
 *
 * They used to resolve separately, and disagreed: the file button was
 * hidden whenever `hideUploads` was set, while the folder button's
 * disabled fallback ignored `hideUploads` entirely — so a remote view
 * with no sync paths showed a dead "folder" button beside no file button
 * at all. Deriving it once is also what keeps the shared-drive viewer and
 * frozen-drive cases from having to be re-implemented per surface: they
 * belong in `hideUploads`, and every surface then follows.
 */
export function resolveUploadAction(gates: UploadActionGates): UploadActionState {
  return gates.hideUploads || gates.isReadOnlyDrive || gates.isSyncPathEmpty ? "hidden" : "enabled";
}
