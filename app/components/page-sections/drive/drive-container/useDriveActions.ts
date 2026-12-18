"use client";

import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";

import { DROP_READ_ONLY, destinationIntoFolder, resolveDriveDropDestination } from "@/app/lib/drive/osDrop";
import { useOsDropTarget } from "@/app/lib/drive/useOsDropTarget";
import { requestUploadPicker } from "@/app/lib/drive/uploadDialogRequest";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import {
  exportFolderZipToPath,
  pickFolderZipSavePath,
} from "@/app/lib/utils/downloadFolder";
import { errorMessage } from "@/lib/utils/errorUtils";

import type { UploadFileHostRef } from "../UploadFileHost";
import type { DriveListing } from "./useDriveListing";
import type { DriveRouteState } from "./useDriveRouteState";
import type { DriveSetup } from "./useDriveSetup";
import type { DriveUploadRoom } from "./useDriveUploadRoom";
import type { OpenDrive } from "./useOpenDrive";

/**
 * What can be done in the view on screen: upload a file or a folder, sync a
 * folder, download the open folder, and where a drop from the OS goes.
 */
export function useDriveActions({
  polkadotAddress,
  route,
  listing,
  setup,
  openDrive,
  room,
  filterDriveLabel,
}: {
  polkadotAddress: string | null | undefined;
  route: DriveRouteState;
  listing: DriveListing;
  setup: DriveSetup;
  openDrive: OpenDrive;
  room: DriveUploadRoom;
  filterDriveLabel: string | null;
}) {
  const {
    activeSyncFolderLabel,
    drivePathsByLabel,
    urlFolderName,
    urlMainFolderActualName,
    urlSubFolderPath,
    urlFolderSource,
    isNested,
    nestedDrive,
    isRemoteRoot,
    isRemoteView,
    isLocalDriveOpen,
    remoteUploadLabel,
  } = route;
  const { refreshNestedListing } = listing;
  const { showCurrentStartSyncingSelector } = setup;
  const { openDriveName, openDriveCanWrite, openDriveWriteRefusal } = openDrive;
  const { isStorageFull, requireUploadRoom } = room;

  const uploadFileRef = useRef<UploadFileHostRef>(null);

  // Folder upload dialog state (lifted from DriveHeader so context menus can trigger it)
  const [isFolderUploadOpen, setIsFolderUploadOpen] = useState(false);
  // When a folder is dropped onto the files table we open the dialog
  // with this path pre-filled. Cleared on close so the next open starts
  // empty (or seeded again by another drop).
  const [folderUploadInitialPath, setFolderUploadInitialPath] = useState<
    string | undefined
  >(undefined);

  const handleFolderUploadOpenChange = useCallback((open: boolean) => {
    setIsFolderUploadOpen(open);
    if (!open) setFolderUploadInitialPath(undefined);
  }, []);

  // A folder dropped on a local drive opens this drive's own folder dialog
  // with it filled in. `OsDropHost` has already applied the upload gates.
  const openFolderUploadWithPath = useCallback((path: string) => {
    setFolderUploadInitialPath(path);
    setIsFolderUploadOpen(true);
  }, []);

  // The drive list is on screen rather than a drive: a drop, and the
  // uploads from its menus, ask where (the upload picker).
  const dropShowsDriveList =
    !(isNested || isRemoteRoot || isLocalDriveOpen) ||
    (showCurrentStartSyncingSelector && !isNested && !isRemoteRoot);

  // Context menu handlers. When storage is blocked the menu items are
  // disabled (no dialog). Drag-and-drop still explains via requireUploadRoom.
  // On the drive list they open the upload picker (any drive, online or
  // synced here, then a folder), so none needs a folder synced here; inside
  // a drive they upload there, as before.
  const handleContextUploadFile = useCallback(async () => {
    if (isStorageFull) return;
    if (dropShowsDriveList) {
      if (!(await requireUploadRoom("file-upload", false))) return;
      requestUploadPicker("files");
      return;
    }
    void uploadFileRef.current?.open();
  }, [isStorageFull, dropShowsDriveList, requireUploadRoom]);

  const handleContextAddFolder = useCallback(async () => {
    if (isStorageFull) return;
    if (!(await requireUploadRoom("folder-upload", false, filterDriveLabel))) {
      return;
    }
    if (dropShowsDriveList) {
      requestUploadPicker("folder");
      return;
    }
    setFolderUploadInitialPath(undefined);
    setIsFolderUploadOpen(true);
  }, [requireUploadRoom, isStorageFull, filterDriveLabel, dropShowsDriveList]);

  // Open the picker here rather than sending the user to Settings.
  //
  // This is the same dialog the Drive page's own "Sync a Folder" button
  // opens; navigating away answered the request by handing the user a
  // different screen and losing the one they were on. Nothing about
  // choosing a folder needs the settings page.
  const [showSyncFolderDialog, setShowSyncFolderDialog] = useState(false);
  const handleContextAddSyncFolder = useCallback(async () => {
    if (isStorageFull) return;
    if (!(await requireUploadRoom("folder-sync", false))) return;
    setShowSyncFolderDialog(true);
  }, [requireUploadRoom, isStorageFull]);

  // Download Folder — only relevant inside a nested folder. The save
  // dialog runs first; spinner + pack IPC start only after a path is
  // chosen. This handler supplies the nested rel-path as `actualFileName`.
  const [isDownloadingFolder, setIsDownloadingFolder] = useState(false);
  const handleDownloadNestedFolder = useCallback(async () => {
    if (!isNested || !polkadotAddress) return;
    const folderName = urlFolderName || urlMainFolderActualName || "Folder";
    const actualFolderPath = urlSubFolderPath || folderName;
    // Save dialog first — the button spinner must not run while the OS
    // picker is open (cancel would flash a loader for no pack work).
    const outputZipPath = await pickFolderZipSavePath(folderName);
    if (!outputZipPath) return;
    setIsDownloadingFolder(true);
    try {
      await exportFolderZipToPath({
        folderName,
        polkadotAddress,
        outputZipPath,
        file: {
          actualFileName: actualFolderPath,
          label: nestedDrive?.label,
          source: urlFolderSource || undefined,
        } as FormattedUserFile,
      });
    } catch (err) {
      console.error("Error downloading folder:", err);
      toast.error(`Failed to download folder: ${errorMessage(err)}`);
    } finally {
      setIsDownloadingFolder(false);
    }
  }, [
    isNested,
    polkadotAddress,
    urlFolderName,
    urlMainFolderActualName,
    urlSubFolderPath,
    nestedDrive,
    urlFolderSource,
  ]);

  // Where a file dropped from the OS goes on this view (`OsDropHost`).
  // The drive list asks which drive; inside a drive or a folder of one the
  // drop goes there, local or remote alike. (`dropShowsDriveList` above.)
  const dropLocalLabel = isNested ? (nestedDrive?.label ?? null) : activeSyncFolderLabel;
  const { destination: dropDestination, blockedReason: dropBlockedReason } =
    resolveDriveDropDestination({
      showsDriveList: dropShowsDriveList,
      remote:
        isRemoteView && remoteUploadLabel
          ? {
              label: remoteUploadLabel,
              parentPath: isNested ? urlSubFolderPath || undefined : undefined,
            }
          : null,
      local: {
        label: dropLocalLabel,
        syncPathMissing: isNested
          ? !nestedDrive?.syncPath
          : !(dropLocalLabel && drivePathsByLabel[dropLocalLabel]),
        folder:
          isNested && urlFolderName
            ? {
                name: urlFolderName,
                subfolder: urlSubFolderPath ?? undefined,
                syncBasePath: nestedDrive?.syncPath || undefined,
              }
            : null,
      },
    });
  useOsDropTarget({
    destination: dropDestination,
    blockedReason: dropBlockedReason,
    name: dropShowsDriveList
      ? "Drive"
      : (isNested ? urlFolderName : null) || openDriveName || "Drive",
    // A drop lands whatever the permission, so a Viewer is told why rather
    // than watching nothing happen.
    writeRefusal: dropShowsDriveList
      ? null
      : (openDriveWriteRefusal ?? (openDriveCanWrite ? null : DROP_READ_ONLY)),
    storageBlocked: isStorageFull,
    openFolder:
      dropDestination?.kind === "local" ? openFolderUploadWithPath : undefined,
    onUploaded: isRemoteView || isNested ? refreshNestedListing : undefined,
    // Files dropped on a folder row go into that folder.
    intoFolder: dropShowsDriveList
      ? undefined
      : (folderPath: string) =>
          destinationIntoFolder(
            dropDestination,
            folderPath,
            (isNested ? nestedDrive?.syncPath : dropLocalLabel ? drivePathsByLabel[dropLocalLabel] : undefined) ||
              undefined,
          ),
  });

  return {
    uploadFileRef,
    isFolderUploadOpen,
    folderUploadInitialPath,
    handleFolderUploadOpenChange,
    handleContextUploadFile,
    handleContextAddFolder,
    showSyncFolderDialog,
    setShowSyncFolderDialog,
    handleContextAddSyncFolder,
    isDownloadingFolder,
    handleDownloadNestedFolder,
  };
}

export type DriveActions = ReturnType<typeof useDriveActions>;
