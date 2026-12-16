"use client";

import type { FC } from "react";

import { useWalletAuth } from "@/app/lib/wallet-auth-context";

import DriveGate from "./drive-container/DriveGate";
import DriveSetupDialogs from "./drive-container/DriveSetupDialogs";
import DriveView from "./drive-container/DriveView";
import { useBrowsedDrive } from "./drive-container/useBrowsedDrive";
import { useDriveActions } from "./drive-container/useDriveActions";
import { useDriveListing } from "./drive-container/useDriveListing";
import { useDriveNavigation } from "./drive-container/useDriveNavigation";
import { useDriveRouteState } from "./drive-container/useDriveRouteState";
import { useDriveSetup } from "./drive-container/useDriveSetup";
import { useDriveHeaderStats, useDriveSources } from "./drive-container/useDriveSources";
import { useDriveUploadRoom } from "./drive-container/useDriveUploadRoom";
import { useDriveViewMode } from "./drive-container/useDriveViewMode";
import { useOpenDrive } from "./drive-container/useOpenDrive";

/**
 * A drive, its folders and its files, for every page that hosts one: Drive,
 * Captures and Shared Drives.
 *
 * The hooks below run in this order because each reads the ones before it:
 * what the account has, which folder is on screen, its rows, the sync setup,
 * moving around, and what may be done there.
 */
const DriveContainer: FC = () => {
  const { polkadotAddress } = useWalletAuth();

  const sources = useDriveSources();
  const { viewMode, handleViewModeChange } = useDriveViewMode();
  const route = useDriveRouteState();
  const browsedDrive = useBrowsedDrive({ polkadotAddress, route });
  const listing = useDriveListing({
    polkadotAddress,
    viewMode,
    sources,
    route,
    browsedDrive,
  });
  const { formattedStorageSize, displayedFileCount } = useDriveHeaderStats({
    activeSyncFolderLabel: route.activeSyncFolderLabel,
    sources,
  });
  const setup = useDriveSetup({ sources, route });
  const navigation = useDriveNavigation({
    syncFolderLabels: sources.syncFolderLabels,
    route,
    listing,
    setup,
  });
  const openDrive = useOpenDrive({ route, navigation });
  const room = useDriveUploadRoom({
    driveStatsError: sources.driveStatsError,
    uploadsGoToSharedDrive: browsedDrive.uploadsGoToSharedDrive,
  });
  const actions = useDriveActions({
    polkadotAddress,
    route,
    listing,
    setup,
    openDrive,
    room,
    filterDriveLabel: browsedDrive.filterDriveLabel,
  });

  return (
    <>
      <DriveGate
        viewMode={viewMode}
        showUploadedBy={browsedDrive.showAddedByFilter}
        error={sources.error}
        onRetry={() => sources.refetchUserFiles()}
        isStorageFull={room.isStorageFull}
        route={route}
        setup={setup}
        navigation={navigation}
      >
        <DriveView
          viewMode={viewMode}
          onViewModeChange={handleViewModeChange}
          formattedStorageSize={formattedStorageSize}
          displayedFileCount={displayedFileCount}
          sources={sources}
          route={route}
          browsedDrive={browsedDrive}
          listing={listing}
          setup={setup}
          navigation={navigation}
          openDrive={openDrive}
          room={room}
          actions={actions}
        />
      </DriveGate>

      <DriveSetupDialogs
        setup={setup}
        actions={actions}
        refetchUserFiles={sources.refetchUserFiles}
      />
    </>
  );
};

export default DriveContainer;
