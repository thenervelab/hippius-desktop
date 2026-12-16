"use client";

import { useMemo } from "react";

import { DRIVE_MOVE_ENABLED } from "@/app/lib/featureFlags";
import {
  FROZEN_REASON,
  READ_ONLY_REASON,
  normalizePath as normalizeMovePath,
} from "@/app/lib/drive-move/moveLogic";
import type { NewFolderTarget } from "@/app/lib/global-atoms/contextMenuAtoms";
import { useDriveSharing } from "@/app/lib/hooks/useDriveSharing";
import {
  useFolderGrantForLabel,
  useSharedDriveMembership,
  useSharedDriveMembershipByIdentity,
} from "@/app/lib/hooks/useSharedDriveRoles";
import { canWriteToDrive, parseDriveRole } from "@/app/lib/shared-drives/roles";
import { driveWriteRefusal } from "@/app/lib/shared-drives/writeRefusal";
import { folderGrantRowView } from "@/components/page-sections/settings/multi-folder-sync/sharedWithMeState";

import type { MoveTarget } from "../move/DriveMoveProvider";
import type { BreadcrumbSegment } from "../SyncFolderBreadcrumb";
import { driveTrail, trailFromPinnedFolder, type TrailTarget } from "../driveTrail";
import type { DriveNavigation } from "./useDriveNavigation";
import type { DriveRouteState } from "./useDriveRouteState";

/**
 * The open drive's name, what this account may do in it, and its breadcrumb.
 */
export function useOpenDrive({
  isRecentFiles,
  route,
  navigation,
}: {
  isRecentFiles: boolean;
  route: DriveRouteState;
  navigation: DriveNavigation;
}) {
  const {
    pinned,
    activeSyncFolderLabel,
    activeRemoteLabel,
    isOnLocalView,
    sharedDriveNames,
    labelDisplayNames,
    drivePathsByLabel,
    urlSubFolderPath,
    urlMainFolderActualName,
    isNested,
    nestedDrive,
    browsedSharedDrive,
  } = route;
  const { handleNavigateToSyncFolderRoot, handleNavigateToBreadcrumbSegment } = navigation;

  // Where the right-click menu's New Folder creates, for whichever view is
  // on screen. Resolved here because this is the component that knows
  // which drive is open and whether it is synced or only browsed — a
  // browsed drive has no directory to make, so it takes the other command.
  //
  // `undefined` on Recent Files: there is no folder open there, and the
  // menu falls back to the main drive's root.
  const openFolderTarget = useMemo<NewFolderTarget | undefined>(() => {
    if (isRecentFiles || isOnLocalView) return undefined;
    const label = isNested ? nestedDrive?.label : (activeRemoteLabel ?? activeSyncFolderLabel);
    if (!label) return undefined;
    const remote = isNested ? Boolean(nestedDrive?.remote) : Boolean(activeRemoteLabel);
    return {
      kind: remote ? "remote" : "local",
      label,
      parentPath: isNested ? (urlSubFolderPath ?? undefined) : undefined,
    };
  }, [
    isRecentFiles,
    isOnLocalView,
    isNested,
    nestedDrive,
    activeRemoteLabel,
    activeSyncFolderLabel,
    urlSubFolderPath,
  ]);

  // The drive the breadcrumb's TOP segment names -- the same expression the
  // segment itself is built from, so the header's shared badge can never
  // describe a different drive from the one the crumb points at.
  const openDriveLabel = useMemo(() => {
    if (isRecentFiles || isOnLocalView) return null;
    return isNested
      ? (nestedDrive?.label ?? null)
      : (activeRemoteLabel ?? activeSyncFolderLabel ?? null);
  }, [
    isRecentFiles,
    isOnLocalView,
    isNested,
    nestedDrive,
    activeRemoteLabel,
    activeSyncFolderLabel,
  ]);

  // A Viewer on somebody else's drive may not add to it. The server refuses
  // the write anyway, so this decides only what the UI OFFERS -- and an
  // upload button that can only fail reports the failure as a sync error,
  // far from the button that caused it.
  const { canWrite: syncedDriveCanWrite, role: syncedDriveRole } = useDriveSharing(
    browsedSharedDrive ? null : openDriveLabel,
  );
  // A drive browsed without syncing it has no local label to look a role up
  // by, so its membership is found by wire identity. Permitted until the
  // listing answers: own drives vastly outnumber member ones, and a write
  // control that appears late on every drive is a worse trade than one that
  // briefly appears for a Viewer.
  const browsedMembership = useSharedDriveMembershipByIdentity(browsedSharedDrive);
  const syncedMembership = useSharedDriveMembership(
    browsedSharedDrive ? null : openDriveLabel,
  );
  // A granted FOLDER (folder roles) has no membership at all: its role and
  // frozen state come from the grant this account holds.
  const openFolderGrant = useFolderGrantForLabel(openDriveLabel);
  const openDriveFrozen = Boolean(
    openFolderGrant.isGrant
      ? openFolderGrant.grant?.frozen
      : browsedSharedDrive
        ? browsedMembership.membership?.frozen
        : syncedMembership.membership?.frozen,
  );
  // The role this account holds on the open drive, for the refusal wording.
  const openDriveRole = openFolderGrant.isGrant
    ? openFolderGrant.grant
      ? parseDriveRole(openFolderGrant.grant.role)
      : null
    : browsedSharedDrive
      ? browsedMembership.membership
        ? parseDriveRole(browsedMembership.membership.role)
        : null
      : syncedDriveRole;
  const openDriveWriteRefusal = driveWriteRefusal(openDriveRole, {
    frozen: openDriveFrozen,
  });

  const openDriveCanWrite = openDriveFrozen
    ? false
    : openFolderGrant.isGrant
      ? // Rust decides it: an Editor grant on a server with writer grants
        // on. A writer grant while the server has writes off only fails.
        Boolean(openFolderGrant.grant?.canWrite)
    : browsedSharedDrive
      ? canWriteToDrive({
          isOwner: false,
          role: browsedMembership.membership
            ? parseDriveRole(browsedMembership.membership.role)
            : undefined,
        }) || !browsedMembership.isSettled
      : syncedDriveCanWrite;

  // The open drive's name. A shared drive's browse label names its owner and
  // a hash, never anything a person would recognise: it shows the name the
  // drive was opened with, else the membership or folder grant the label
  // stands for. That second half is what keeps the name after a reload into
  // a folder of the drive, where the URL no longer carries it.
  const openDriveName = useMemo(() => {
    if (!openDriveLabel) return null;
    const fromShare = openFolderGrant.grant
      ? folderGrantRowView(openFolderGrant.grant).folderName
      : browsedSharedDrive
        ? browsedMembership.membership?.displayLabel
        : undefined;
    return (
      sharedDriveNames.get(openDriveLabel) ??
      fromShare ??
      labelDisplayNames[openDriveLabel] ??
      openDriveLabel
    );
  }, [
    openDriveLabel,
    openFolderGrant.grant,
    browsedSharedDrive,
    browsedMembership.membership,
    sharedDriveNames,
    labelDisplayNames,
  ]);

  const newFolderTarget = useMemo<NewFolderTarget | undefined>(
    () => openFolderTarget && { ...openFolderTarget, driveName: openDriveName ?? undefined },
    [openFolderTarget, openDriveName],
  );

  // Where a move starts from: the drive and folder on screen. Only inside a
  // drive; Recent Files and the drive list move nothing. The reason is the
  // short form for the drag label, not the full refusal sentence.
  // No target is how a lane without Move hides every Move entry point.
  const moveTarget = useMemo<MoveTarget | null>(() => {
    if (!DRIVE_MOVE_ENABLED || !newFolderTarget?.label) return null;
    return {
      label: newFolderTarget.label,
      remote: newFolderTarget.kind === "remote",
      parentPath: normalizeMovePath(newFolderTarget.parentPath),
      driveName: openDriveName ?? newFolderTarget.label,
      syncPath: drivePathsByLabel[newFolderTarget.label] ?? null,
      readOnlyReason: openDriveFrozen
        ? FROZEN_REASON
        : openDriveWriteRefusal || !openDriveCanWrite
          ? READ_ONLY_REASON
          : null,
    };
  }, [
    newFolderTarget,
    openDriveName,
    drivePathsByLabel,
    openDriveFrozen,
    openDriveWriteRefusal,
    openDriveCanWrite,
  ]);

  // The crumbs after the root (`driveTrail`): the open drive, then each
  // folder down to the one on screen. The root crumb itself is the page the
  // drive was opened from, drawn by the breadcrumb.
  const breadcrumbSegments = useMemo<BreadcrumbSegment[]>(() => {
    if (isRecentFiles || isOnLocalView) return [];
    const topIsRemote = isNested
      ? Boolean(nestedDrive?.remote)
      : Boolean(activeRemoteLabel);
    const steps = driveTrail({
      drive: openDriveLabel
        ? { label: openDriveLabel, remote: topIsRemote, name: openDriveName ?? openDriveLabel }
        : null,
      nested: isNested,
      subFolderPath: urlSubFolderPath,
      mainFolderActualName: urlMainFolderActualName,
    });
    const go = (target: TrailTarget) =>
      target.kind === "drive"
        ? () =>
            handleNavigateToSyncFolderRoot(
              target.label,
              target.remote,
              sharedDriveNames.get(target.label),
            )
        : () => handleNavigateToBreadcrumbSegment(target.name, target.subPath);
    // A page rooted at a folder starts its trail there.
    return trailFromPinnedFolder(steps, pinned).map((step) => ({
      label: step.label,
      title: step.label,
      onClick: step.target ? go(step.target) : undefined,
      // A crumb above the folder on screen takes a drop: the drive's top
      // level, or that folder's drive-relative path.
      dropPath: step.target
        ? step.target.kind === "drive"
          ? ""
          : normalizeMovePath(step.target.subPath)
        : undefined,
    }));
  }, [
    isRecentFiles,
    isOnLocalView,
    isNested,
    nestedDrive,
    openDriveLabel,
    openDriveName,
    sharedDriveNames,
    urlSubFolderPath,
    urlMainFolderActualName,
    activeRemoteLabel,
    pinned,
    handleNavigateToSyncFolderRoot,
    handleNavigateToBreadcrumbSegment,
  ]);

  return {
    newFolderTarget,
    openDriveLabel,
    openDriveName,
    openDriveCanWrite,
    openDriveWriteRefusal,
    moveTarget,
    breadcrumbSegments,
  };
}

export type OpenDrive = ReturnType<typeof useOpenDrive>;
