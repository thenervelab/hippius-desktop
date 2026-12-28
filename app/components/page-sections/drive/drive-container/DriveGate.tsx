"use client";

import type { ReactNode } from "react";

import CardViewSkeleton from "../card-view/CardViewSkeleton";
import DriveOnboarding from "../DriveOnboarding";
import FilesLoadError from "../FilesLoadError";
import FilesTableSkeleton from "../files-table/FilesTableSkeleton";
import type { DriveNavigation } from "./useDriveNavigation";
import type { DriveRouteState } from "./useDriveRouteState";
import type { DriveSetup } from "./useDriveSetup";

interface DriveGateProps {
  viewMode: "list" | "card";
  /** The drive table's Added by column, so the skeleton lines up with it. */
  showUploadedBy: boolean;
  /** The file list could not be read, and none was loaded before. */
  error: unknown;
  onRetry: () => void;
  isStorageFull: boolean;
  route: DriveRouteState;
  setup: DriveSetup;
  navigation: DriveNavigation;
  children: ReactNode;
}

/**
 * What stands in front of a drive's files: loading, the folder list with its
 * sync setup, or a failed listing. Otherwise the files (`children`).
 */
export default function DriveGate({
  viewMode,
  showUploadedBy,
  error,
  onRetry,
  isStorageFull,
  route,
  setup,
  navigation,
  children,
}: DriveGateProps) {
  const { isNested, isRemoteRoot, isLocalDriveOpen, isOnLocalView } = route;
  const {
    isCheckingSyncPath,
    isLoadingPrivatePath,
    isSyncPathConfigured,
    showCurrentStartSyncingSelector,
    handleOnboardingSyncStarted,
  } = setup;
  const { handleSelectFolderFromCards, handleSelectRemoteFolderFromCards } = navigation;

  // Show loading while checking sync path or while loading sync paths.
  // Nested mode skips this check — by the time we have a `?subFolderPath`
  // URL, sync was already configured, and the nested listing hook owns
  // its own loading state surfaced through DriveContent.
  const shouldShowLoading =
    !isNested && (isCheckingSyncPath || isLoadingPrivatePath);

  if (shouldShowLoading) {
    return viewMode === "card" ? (
      <CardViewSkeleton />
    ) : (
      <FilesTableSkeleton showUploadedBy={showUploadedBy} />
    );
  }
  if (
    isSyncPathConfigured === false &&
    !isNested &&
    !isRemoteRoot &&
    !isLocalDriveOpen
  ) {
    // `!isRemoteRoot` / `!isLocalDriveOpen` on this and the branches below:
    // an account with no PRIVATE sync path can still open a drive — a
    // browsed one, or a shared one installed from another account — and
    // that view must win over the onboarding/cards screens.
    return (
      <DriveOnboarding
        onSyncStarted={handleOnboardingSyncStarted}
        onSelectFolder={handleSelectFolderFromCards}
        onOpenRemoteFolder={handleSelectRemoteFolderFromCards}
        isStorageFull={isStorageFull}
      />
    );
  }
  if (
    showCurrentStartSyncingSelector &&
    !isNested &&
    !isRemoteRoot
  ) {
    // Show onboarding when Start Syncing is clicked. It still takes
    // `onSelectFolder`: the cards it renders are the same rows, and a row
    // that opens on one screen and does nothing on another is the bug this
    // pair of omissions caused.
    return (
      <DriveOnboarding
        onSyncStarted={handleOnboardingSyncStarted}
        onSelectFolder={handleSelectFolderFromCards}
        onOpenRemoteFolder={handleSelectRemoteFolderFromCards}
        isStorageFull={isStorageFull}
      />
    );
  }
  if (isOnLocalView && !isNested && !isRemoteRoot) {
    // User clicked the "Local" breadcrumb segment. Reuses DriveOnboarding
    // for the cards view, but here we also pass `onSelectFolder` so a
    // card click switches the active folder instead of just opening the
    // action menu.
    // resumes on the same section the user last viewed.
    return (
      <DriveOnboarding
        onSyncStarted={handleOnboardingSyncStarted}
        onSelectFolder={handleSelectFolderFromCards}
        onOpenRemoteFolder={handleSelectRemoteFolderFromCards}
        isStorageFull={isStorageFull}
      />
    );
  }

  // Only where the files would show: the drive list above reads its own
  // data and says itself when that fails, so a failed file listing must not
  // put "Couldn't load your files" in place of the drives.
  if (error && !isNested) {
    return <FilesLoadError error={error} onRetry={onRetry} />;
  }

  return <>{children}</>;
}
