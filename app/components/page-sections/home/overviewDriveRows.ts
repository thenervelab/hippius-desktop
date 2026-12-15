// The Overview's Files list, pure parts: the Drive table row each drive is
// shown as, and where opening a row goes.

import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { driveFolderRoute } from "@/app/lib/routes";
import { driveRelativePathFor } from "@/app/lib/utils/driveRelativePath";
import { REMOTE_SOURCE_PREFIX, remoteLabelFromSource } from "@/app/lib/utils/remoteSource";
import {
  folderRowLabel,
  isCloudOnly,
  presenceLabel,
  type FolderRow,
} from "@/components/page-sections/drive/folder-list/folderRows";

/**
 * A drive as a row of the Drive's own table and grid (`isDriveRoot`, as on
 * Starred): it expands to the drive's top level, opens the drive, and offers
 * nothing that would act on its sync root as a folder.
 *
 * A drive synced here is read from disk, any other from the server, and its
 * row says where it lives, in the Drive list's own words.
 */
export function overviewDriveRow(row: FolderRow): FormattedUserFile {
  const label = folderRowLabel(row);
  const remote = isCloudOnly(row.presence);
  return {
    name: row.folderName,
    actualFileName: "",
    size: row.totalBytes,
    fileCount: row.fileCount,
    // When the drive last changed, which is what a folder's date is across
    // the Drive. 0 (never uploaded from here) shows as a dash.
    createdAt: row.lastModified,
    lastChargedAt: row.lastModified,
    arionHash: "",
    arionCid: "",
    minerIds: [],
    isAssigned: true,
    isErasureCoded: false,
    mainReqHash: "",
    isFolder: true,
    isDriveRoot: true,
    type: "private",
    syncStatus: "synced",
    label,
    source: remote ? `${REMOTE_SOURCE_PREFIX}${label}` : row.local?.localPath || undefined,
    remoteDriveLabel: remote ? label : undefined,
    location: remote ? presenceLabel(row) : undefined,
  };
}

/**
 * Where a folder on the Overview opens: the Drive page, at that folder of its
 * own drive. `parentPath` is the folder an expanded row sits in.
 */
export function overviewFolderHref(
  folder: FormattedUserFile,
  parentPath?: string,
): string | null {
  const remoteLabel = remoteLabelFromSource(folder.source) ?? folder.remoteDriveLabel ?? null;
  const label = remoteLabel ?? folder.label ?? null;
  if (!label) return null;
  const path = folder.isDriveRoot
    ? ""
    : driveRelativePathFor({ ...folder, isFolder: true }, parentPath ?? "");
  return driveFolderRoute(label, remoteLabel !== null, path || undefined);
}
