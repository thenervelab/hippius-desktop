"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAtomValue } from "jotai";
import { toast } from "sonner";

import { hasConfiguredDrivesAtom } from "@/app/lib/global-atoms/unpinAtoms";
import { DROP_READ_ONLY, resolveDriveDropDestination } from "@/app/lib/drive/osDrop";
import { useOsDropTarget } from "@/app/lib/drive/useOsDropTarget";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import {
  exportFolderZipToPath,
  pickFolderZipSavePath,
} from "@/app/lib/utils/downloadFolder";
import { errorMessage } from "@/lib/utils/errorUtils";

import { NO_DRIVE_TO_UPLOAD_TO, type UploadFileHostRef } from "../UploadFileHost";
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
  isRecentFiles,
  polkadotAddress,
  route,
  listing,
  setup,
  openDrive,
  room,
  filterDriveLabel,
}: {
  isRecentFiles: boolean;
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

  const hasConfiguredDrives = useAtomValue(hasConfiguredDrivesAtom);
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

  // Context menu handlers. When storage is blocked the menu items are
  // disabled (no dialog). Drag-and-drop still explains via requireUploadRoom.
  const handleContextUploadFile = useCallback(() => {
    if (isStorageFull) return;
    void uploadFileRef.current?.open();
  }, [isStorageFull]);

  const handleContextAddFolder = useCallback(async () => {
    if (isStorageFull) return;
    if (!(await requireUploadRoom("folder-upload", false, filterDriveLabel))) {
      return;
    }
    if (!hasConfiguredDrives) {
      toast.warning(NO_DRIVE_TO_UPLOAD_TO);
      return;
    }
    setFolderUploadInitialPath(undefined);
    setIsFolderUploadOpen(true);
  }, [requireUploadRoom, isStorageFull, filterDriveLabel, hasConfiguredDrives]);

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

  // Handle file drop events
  useEffect(() => {
    const handleFileDrop = (event: Event) => {
      const customEvent = event as CustomEvent;
      if (customEvent.detail?.files && uploadFileRef.current) {
        console.log(
          "Handling files via global event",
          customEvent.detail.files,
        );
        uploadFileRef.current.openWithFiles(customEvent.detail.files);
      }
    };

    window.addEventListener("hippius:file-drop", handleFileDrop);
    return () => {
      window.removeEventListener("hippius:file-drop", handleFileDrop);
    };
  }, []);

  // Where a file dropped from the OS goes on this view (`OsDropHost`).
  // Recent Files and the drive list ask which drive; inside a drive or a
  // folder of one the drop goes there, local or remote alike.
  const dropShowsDriveList =
    isRecentFiles ||
    !(isNested || isRemoteRoot || isLocalDriveOpen) ||
    (showCurrentStartSyncingSelector && !isNested && !isRemoteRoot);
  const dropLocalLabel = isNested ? (nestedDrive?.label ?? null) : activeSyncFolderLabel;
  const { destination: dropDestination, blockedReason: dropBlockedReason } =
    resolveDriveDropDestination({
      isRecentFiles,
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
