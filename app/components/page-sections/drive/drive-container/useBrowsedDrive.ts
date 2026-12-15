"use client";

import { useDriveSharing } from "@/app/lib/hooks/useDriveSharing";
import {
  useFolderGrantForLabel,
  useMemberDriveLabels,
  useSharedDriveMembership,
  useSharedDriveMembershipByIdentity,
} from "@/app/lib/hooks/useSharedDriveRoles";
import { isMemberDriveLabel } from "@/app/lib/utils/folderShareGating";

import { useUploaderOptions } from "../AddedByFilter";
import type { DriveRouteState } from "./useDriveRouteState";

/**
 * Whose drive is on screen: whose plan pays for it, and who may have added
 * the files in it (the "Added by" filter and column).
 */
export function useBrowsedDrive({
  isRecentFiles,
  polkadotAddress,
  route,
}: {
  isRecentFiles: boolean;
  polkadotAddress: string | null | undefined;
  route: DriveRouteState;
}) {
  const {
    activeSyncFolderLabel,
    activeRemoteLabel,
    isOnLocalView,
    remoteUploadLabel,
    browsedSharedDrive,
  } = route;

  const memberDriveLabels = useMemberDriveLabels();
  // Inside someone else's drive the figure is that drive's size (owner pays),
  // not this account's quota — console uses "Drive size:" for that.
  const storageLabel = isMemberDriveLabel(
    remoteUploadLabel ?? activeSyncFolderLabel ?? activeRemoteLabel,
    memberDriveLabels,
  )
    ? "Drive size:"
    : "Storage Used:";

  // Label of the drive currently open (root or nested) — same expression the
  // header / Added-by filter use, before the breadcrumb memo.
  const filterDriveLabel =
    isRecentFiles || isOnLocalView
      ? null
      : (remoteUploadLabel ?? activeSyncFolderLabel ?? activeRemoteLabel ?? null);
  // Uploads into a drive shared with this account are paid for by its
  // owner, so this account's own plan never dims or blocks them; the click
  // asks Rust about the drive instead (`requireUploadRoom`'s `driveLabel`).
  const uploadsGoToSharedDrive = isMemberDriveLabel(
    filterDriveLabel,
    memberDriveLabels,
  );
  const filterDriveSharing = useDriveSharing(
    browsedSharedDrive ? null : filterDriveLabel,
  );
  const filterSyncedMembership = useSharedDriveMembership(
    browsedSharedDrive ? null : filterDriveLabel,
  );
  const showAddedByFilter =
    Boolean(filterDriveLabel) &&
    (Boolean(browsedSharedDrive) || filterDriveSharing.isShared);
  const addedByOwnerSs58 = browsedSharedDrive
    ? browsedSharedDrive.ownerSs58
    : (filterSyncedMembership.membership?.ownerSs58 ??
      (filterDriveSharing.isShared ? (polkadotAddress ?? undefined) : undefined));
  const addedByTarget = browsedSharedDrive
    ? {
        ownerSs58: browsedSharedDrive.ownerSs58,
        folderHash: browsedSharedDrive.folderHash,
      }
    : filterSyncedMembership.membership
      ? {
          ownerSs58: filterSyncedMembership.membership.ownerSs58,
          folderHash: filterSyncedMembership.membership.folderHash,
        }
      : undefined;
  // The owner's name, for the owner's filter option and the column's hover:
  // from the membership of a drive shared with this account, or the folder
  // grant for a shared folder. On an own drive the owner is "You".
  const addedByBrowsedMembership =
    useSharedDriveMembershipByIdentity(browsedSharedDrive).membership;
  const addedByBrowsedGrant = useFolderGrantForLabel(
    browsedSharedDrive ? remoteUploadLabel : null,
  ).grant;
  const addedByOwnerName = browsedSharedDrive
    ? (addedByBrowsedMembership?.ownerName ?? addedByBrowsedGrant?.ownerName)
    : filterSyncedMembership.membership?.ownerName;
  const addedByOptions = useUploaderOptions(
    showAddedByFilter ? filterDriveLabel : null,
    addedByOwnerSs58,
    polkadotAddress ?? undefined,
    addedByTarget,
    addedByOwnerName,
  );

  return {
    storageLabel,
    filterDriveLabel,
    uploadsGoToSharedDrive,
    showAddedByFilter,
    addedByOwnerSs58,
    addedByOwnerName,
    addedByOptions,
  };
}

export type BrowsedDrive = ReturnType<typeof useBrowsedDrive>;
