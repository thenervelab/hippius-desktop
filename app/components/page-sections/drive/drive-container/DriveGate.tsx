"use client";

import type { ReactNode } from "react";

import * as Typography from "@/components/ui/typography";
import { errorMessage } from "@/lib/utils/errorUtils";

import CardViewSkeleton from "../card-view/CardViewSkeleton";
import DriveOnboarding from "../DriveOnboarding";
import FilesTableSkeleton from "../files-table/FilesTableSkeleton";
import type { DriveNavigation } from "./useDriveNavigation";
import type { DriveRouteState } from "./useDriveRouteState";
import type { DriveSetup } from "./useDriveSetup";

interface DriveGateProps {
  isRecentFiles: boolean;
  viewMode: "list" | "card";
  /** The drive table's Added by column, so the skeleton lines up with it. */
  showUploadedBy: boolean;
  /** The file list could not be read at all. */
  error: unknown;
  onRetry: () => void;
  isStorageFull: boolean;
  route: DriveRouteState;
  setup: DriveSetup;
  navigation: DriveNavigation;
  children: ReactNode;
}

/**
 * What stands in front of a drive's files: loading, a failed listing, or the
 * folder list with its sync setup. Otherwise the files (`children`).
 */
export default function DriveGate({
  isRecentFiles,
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
      <CardViewSkeleton isRecentFiles={isRecentFiles} />
    ) : (
      <FilesTableSkeleton
        isRecentFiles={isRecentFiles}
        showUploadedBy={showUploadedBy}
      />
    );
  }
  if (error && !isRecentFiles && !isNested) {
    // `useUserFiles` exposes a terminal error (after TanStack Query's
    // retry budget is exhausted or the 15 s wall-clock cap in the
    // query fires). Without an explicit branch here the page stayed
    // blank with only the reauth banner at the top, which the user
    // reported as "loads indefinitely without displaying any content".
    return (
      <div className="flex flex-col items-center justify-center py-16 px-4 text-center">
        <Typography.P size="md" className="font-medium text-error-60 mb-2">
          Couldn&apos;t load your files right now.
        </Typography.P>
        <Typography.P size="sm" className="text-grey-50 max-w-md">
          {errorMessage(error)}
        </Typography.P>
        <button
          type="button"
          className="mt-6 text-sm font-medium text-primary-50 hover:text-primary-40"
          onClick={onRetry}
        >
          Try again
        </button>
      </div>
    );
  }
  if (
    isSyncPathConfigured === false &&
    !isRecentFiles &&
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
    !isRecentFiles &&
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
  if (isOnLocalView && !isRecentFiles && !isNested && !isRemoteRoot) {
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

  return <>{children}</>;
}
