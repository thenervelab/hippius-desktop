"use client";

import React, {
  FC,
  useState,
  useEffect,
  useMemo,
  useCallback,
  useRef,
} from "react";
import {
  errorMessage,
  getSessionAuthErrorMessage,
  isSessionAuthError,
} from "@/lib/utils/errorUtils";
import { ShieldAlert } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import useUserFiles, {
  FormattedUserFile,
} from "@/app/lib/hooks/use-user-files";
import { useUploadFeed } from "@/app/lib/hooks/useUploadFeed";
import * as Typography from "@/components/ui/typography";
import FilesTableSkeleton from "./files-table/FilesTableSkeleton";
import CardViewSkeleton from "./card-view/CardViewSkeleton";
import DriveOnboarding from "./DriveOnboarding";
import { AddLocalFolderDialog } from "@/components/page-sections/settings/AddLocalFolderDialog";
import type { AddButtonRef } from "./AddFileButton";
import { getPrivateSyncPath } from "@/lib/utils/syncPathUtils";
import { useDriveStorageStats } from "@/app/lib/hooks/api/useDriveStorageStats";
import { formatBytes } from "@/app/lib/utils/formatBytes";
import type { FileExtension } from "@/app/lib/utils/fileTypeMapper";
import type { DateRange } from "@/app/lib/types/dateRange";
import {
  generateActiveFilters,
  ActiveFilter,
} from "@/lib/utils/fileFilterUtils";
import { useFilteredFiles } from "@/app/lib/hooks/useFilteredFiles";
import { useRecursiveFileSearch } from "@/app/lib/hooks/useRecursiveFileSearch";
import { useDriveScopedSearch } from "@/app/lib/hooks/useDriveScopedSearch";
import { Pagination } from "@/components/ui/table";
import {
  BROWSE_PAGE_SIZE_OPTIONS,
  shouldShowBrowsePager,
} from "./browsePager";
import { browsePageSizeAtom } from "@/app/lib/global-atoms/drivePagingAtoms";
import type { SortingState } from "@tanstack/react-table";
import {
  filterCriteriaAreActive,
  isDriveFolderListView,
  isNestedFolderView,
  shouldHintSearchTermTooShort,
  shouldUseDriveScopedSearch,
  shouldUseRecursiveSearch,
} from "@/lib/utils/filesViewMode";
import { isExcludedSyncStatus } from "@/lib/utils/syncStatusDisplay";
import { useHasExclusions } from "@/app/lib/hooks/useDriveExclusions";
import { shouldOfferExcludedFilter } from "./excludedFilterVisibility";
import { pagerStripeClass } from "./pagerStripe";
import DriveHeader from "./DriveHeader";
import DriveContent from "./DriveContent";
import type { NewFolderTarget } from "@/app/lib/global-atoms/contextMenuAtoms";
import { useUrlParams } from "@/app/utils/hooks/useUrlParams";
import { navReclickAtom } from "@/app/components/sidebar/sideBarAtoms";
import { shouldHandleReclick } from "@/app/components/sidebar/navReclick";
import {
  useNestedFolderListing,
  remoteLabelFromSource,
} from "@/app/lib/hooks/use-nested-folder-listing";
import {
  exportFolderZipToPath,
  pickFolderZipSavePath,
} from "@/app/lib/utils/downloadFolder";
import { BreadcrumbSegment } from "./SyncFolderBreadcrumb";
import { useDriveSharing } from "@/app/lib/hooks/useDriveSharing";
import { useUploaderOptions } from "./AddedByFilter";
import { matchesUploader } from "@/app/lib/shared-drives/uploaderFilter";
import {
  useMemberDriveLabels,
  useSharedDriveMembership,
  useSharedDriveMembershipByIdentity,
  useFolderGrantForLabel,
} from "@/app/lib/hooks/useSharedDriveRoles";
import { canWriteToDrive, parseDriveRole } from "@/app/lib/shared-drives/roles";
import { driveWriteRefusal } from "@/app/lib/shared-drives/writeRefusal";
import DriveMoveProvider, { type MoveTarget } from "./move/DriveMoveProvider";
import { DRIVE_MOVE_ENABLED } from "@/app/lib/featureFlags";
import {
  FROZEN_REASON,
  READ_ONLY_REASON,
  normalizePath as normalizeMovePath,
} from "@/app/lib/drive-move/moveLogic";
import {
  parseSharedDriveLabel,
  browseNameFromUrl,
} from "@/app/lib/shared-drives/sharedDriveLabel";
import { isMemberDriveLabel } from "@/app/lib/utils/folderShareGating";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { driveAtFolderListAtom } from "@/app/lib/global-atoms/driveViewAtoms";
import {
  getViewModePreference,
  saveViewModePreference,
} from "@/lib/utils/userPreferencesDb";
import { useInfiniteScroll } from "@/lib/hooks/use-infinite-scroll";
import { FILES_MUTATED_EVENT } from "@/app/lib/utils/fileMutationEvents";
import {
  pendingRemovalsAtom,
  useRemovalClock,
  withoutPendingRemovals,
} from "@/app/lib/drive/pendingRemovals";
import { driveRelativePathFor } from "@/app/lib/utils/driveRelativePath";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import { useInvokeQuery } from "@/app/lib/hooks/api/useInvokeQuery";
import { useStorageOverview } from "@/app/lib/hooks/api/useStorageOverview";
import { useCreditCheck } from "@/lib/hooks/useCreditCheck";
import { isUploadBlocked } from "@/app/components/page-sections/drive/uploadRoomState";
import {
  triggerSyncPathRefreshAtom,
  hasConfiguredDrivesAtom,
  driveStatusesAtom,
} from "@/app/lib/global-atoms/unpinAtoms";
import { FileSelectionProvider } from "@/app/contexts/FileSelectionContext";
import { SelectionBarRoom } from "./SelectionActionBar";
import { SyncConnectivityAlert } from "@/components/ui/SyncConnectivityAlert";
import { HcfsSetupDialog } from "../settings/HcfsSetupDialog";
import { MnemonicBackupDialog } from "../settings/MnemonicBackupDialog";
import { useHcfsSync } from "@/app/lib/hooks/useHcfsSync";
import { toast } from "sonner";
import { cn } from "@/app/lib/utils";
import UploadingHereStrip from "./UploadingHereStrip";
import { resolvePendingFolder, shouldOpenFromUrl, type PendingFolder } from "./openFolderPath";
import { invoke } from "@tauri-apps/api/core";
import { highlightRequestFromUrl, type HighlightRequest } from "./highlightEntry";
import { useDriveHighlight } from "./useDriveHighlight";
import { useDriveRoute } from "./driveRoute";
import { DROP_READ_ONLY, resolveDriveDropDestination } from "@/app/lib/drive/osDrop";
import { useOsDropTarget } from "@/app/lib/drive/useOsDropTarget";
import {
  driveRootHref,
  driveTrail,
  initialDriveView,
  isInsidePinnedFolder,
  openSubfolderInDrive,
  pinnedFolderHref,
  pinnedOpenFolder,
  trailFromPinnedFolder,
  urlAfterOpen,
  type TrailTarget,
} from "./driveTrail";
import { folderGrantRowView } from "../settings/multi-folder-sync/sharedWithMeState";

/**
 * Rows per page in the browsed file list.
 *
 * Fifteen, the same default the console settled on: roughly what fits above
 * the fold on a laptop, so the pager is reachable without scrolling to find
 * it. A pager the reader has to hunt for is the problem infinite scroll had.
 */

/**
 * Table column id -> the field name `/browse` sorts on.
 *
 * Sending a name the server does not know is not an error it reports: it
 * soft-falls back to its alphabetical listing, so a wrong key here shows up
 * as "sorting does nothing" rather than as a failure. Same mapping the
 * console keeps, for the same reason.
 */
const BROWSE_SORT_FIELD: Record<string, string | undefined> = {
  name: "file_name",
  size: "size_bytes",
  date_uploaded: "created_at",
  type: "extension",
};

const DriveContainer: FC<{ isRecentFiles?: boolean }> = ({
  isRecentFiles = false,
}) => {
  const { polkadotAddress, getMnemonic } = useWalletAuth();

  // Indexer-based drive stats (same source as Home page for consistency).
  // Single round-trip returns size + count from the same snapshot.
  const {
    data: driveStats,
    isError: isDriveStatsError,
    error: driveStatsError,
  } = useDriveStorageStats();
  const remoteStorageStats = driveStats;
  const remoteFileCount = driveStats?.fileCount;

  // Regular files hook
  const {
    data: regularFilesData,
    isLoading: isRegularFilesLoading,
    refetch: refetchUserFiles,
    error,
  } = useUserFiles();

  // Recent files: account-wide "last uploads" (same source as the search
  // palette) overlaid with this device's live sync progress, so files that
  // are currently uploading or failed appear alongside completed uploads.
  // Capped at 10 (product decision 2026-08-27 — same cap as the sync widget
  // and tray feed); ordered uploading → failed → completed by `mergeUploadFeed`.
  const {
    data: recentFilesData,
    isLoading: isRecentFilesLoading,
    refetch: refetchRecentFiles,
  } = useUploadFeed(10);

  // Loading + fetching flags are computed AFTER nested-mode resolution
  // below (so they can branch on `isNested`). See `isLoading` / `isFetching`
  // declarations following the `useNestedFolderListing` call.

  const addButtonRef = useRef<AddButtonRef>(null);
  const [viewMode, setViewMode] = useState<"list" | "card">("list");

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

  const [selectedPrivateFolderPath, setSelectedPrivateFolderPath] = useState(
    undefined as string | null | undefined,
  );

  // Loading states for sync paths
  const [isLoadingPrivatePath, setIsLoadingPrivatePath] = useState(true);

  // Active sync folder for the breadcrumb-based drive view. Replaces the
  // legacy "All / per-folder tabs" flow with a single-folder-at-a-time
  // model where the user navigates back to a "Local" cards view via the
  // breadcrumb (see SyncFolderBreadcrumb / DriveOnboarding).
  //
  // - `activeSyncFolderLabel`: which folder is open, for the session
  //   only. `null` means we
  //   haven't picked a folder yet (first launch or saved label removed);
  //   the bootstrap effect below resolves it to the first available label.
  // - `isOnLocalView`: true on the main folder list, false inside a
  //   specific folder. Starts TRUE and is no longer persisted — opening
  //   the app, or clicking Drive, always lands on the full list rather
  //   than wherever the last session happened to end.
  //
  // A page that pins this container to one drive (the Captures page) opens
  // straight into it and never shows the folder list. A page with a
  // `parent` (Shared Drives) mounts it only while a drive is in the URL, and
  // starts in that drive (`initialDriveView`).
  const driveRoute = useDriveRoute();
  const { basePath, pinned, parent } = driveRoute;
  const initialSearchParams = useSearchParams();
  const [initialView] = useState(() =>
    initialDriveView({
      pinned,
      parent,
      open: initialSearchParams.get("openLabel")
        ? {
            label: initialSearchParams.get("openLabel")!,
            remote: initialSearchParams.get("openRemote") === "1",
          }
        : null,
    }),
  );
  const [activeSyncFolderLabel, setActiveSyncFolderLabel] = useState<
    string | null
  >(initialView.syncLabel);
  const [isOnLocalView, setIsOnLocalView] = useState(initialView.onFolderList);
  // Tracks whether the saved label has been hydrated, so the bootstrap
  // / fallback effects don't fight each other on first mount.
  const [activeFolderHydrated, setActiveFolderHydrated] = useState(false);

  // A label the user JUST selected or added this session that may not yet
  // appear in `syncFolderLabels` (that list lags behind a `refetchUserFiles`).
  // The reconcile effect below must not treat such a label as "removed" and
  // bounce the user back to the first folder — the bug where syncing a 2nd
  // folder dropped the user onto the 1st. Cleared once the list catches up.
  // A pinned drive just set up is in the same position until the list has it.
  const pendingActiveLabelRef = useRef<string | null>(initialView.syncLabel);

  // Search state
  const [searchTerm, setSearchTerm] = useState<string>("");

  // Filter states - using a single atomic state to prevent race conditions.
  // `fileExtension` is the console-style single-select specific extension
  // ("mp4", "jpg", ...). The legacy multi-select coarse category has been
  // removed in favour of the grouped extension dropdown shipped to align
  // with hippius-console's File Type filter.
  const [filterState, setFilterState] = useState({
    fileExtension: undefined as FileExtension | undefined,
    dateRange: undefined as DateRange | undefined,
    fileSize: 0,
    fileSizes: [] as number[],
    excludedOnly: false,
    uploadedBy: undefined as string | undefined,
    lastUpdated: Date.now(),
  });

  // Active filters state
  const [activeFilters, setActiveFilters] = useState<ActiveFilter[]>([]);

  // Console #920 parity: leaving a drive or folder must not carry its
  // search/filters into the next one. Keyed on the open location so every
  // navigation path (breadcrumb, cards, nested URL) clears the same way.
  const clearSearchAndFilters = useCallback(() => {
    setSearchTerm("");
    setFilterState({
      fileExtension: undefined,
      dateRange: undefined,
      fileSize: 0,
      fileSizes: [],
      excludedOnly: false,
      uploadedBy: undefined,
      lastUpdated: Date.now(),
    });
  }, []);

  // State to track if sync folder is configured
  const [isSyncPathConfigured, setIsSyncPathConfigured] = useState<
    boolean | null
  >(null);
  const [isCheckingSyncPath, setIsCheckingSyncPath] = useState(true);
  const [showPrivateStartSyncingSelector, setShowPrivateStartSyncingSelector] =
    useState(false);

  const syncPathRefreshTrigger = useAtomValue(triggerSyncPathRefreshAtom);
  const triggerSyncPathRefresh = useSetAtom(triggerSyncPathRefreshAtom);
  const isSyncConfigured = useAtomValue(hasConfiguredDrivesAtom);

  // Live credit-eligibility check for the "file-upload" action. Drives
  // the no-credits variant of FilesNoEntriesFound shown when the user's
  // sync folder is empty AND they can't afford to upload anything.
  // Action enum mirrors Rust's `BillableAction` (see
  // `src-tauri/src/billing/eligibility.rs`). We refetch on window focus
  // so a top-up in another window flips the gate without a manual refresh.
  const { data: fileUploadEligibility } = useInvokeQuery<{
    eligible: boolean;
  }>({
    command: "check_action_eligibility",
    queryKey: (addr) => ["drive-storage-eligibility", "file-upload", addr],
    params: (addr) => ({ accountId: addr, action: "file-upload" }),
    options: {
      staleTime: 30_000,
      refetchOnWindowFocus: true,
    },
  });
  // `check_action_eligibility` answers Drive actions from the plan's
  // storage allowance now, not from a credit balance. Overview is the
  // proactive UI gate for access-key / no-plan and at-or-over capacity:
  // `/can_upload` fail-opens and is polled with 0 bytes, so it alone
  // left Folder/File/Sync looking live on a no-plan account.
  const { data: storageOverview, error: storageOverviewError } =
    useStorageOverview();
  const indexerAuthError = isSessionAuthError(driveStatsError)
    ? driveStatsError
    : isSessionAuthError(storageOverviewError)
      ? storageOverviewError
      : null;
  // This account's OWN plan has no room. Says nothing about a drive shared
  // with it, which its owner pays for: see `isStorageFull` below.
  const ownStorageFull = isUploadBlocked(
    storageOverview,
    fileUploadEligibility?.eligible === false,
  );
  const { requireUploadRoom } = useCreditCheck();

  // A folder dropped on a local drive opens this drive's own folder dialog
  // with it filled in. `OsDropHost` has already applied the upload gates.
  const openFolderUploadWithPath = useCallback((path: string) => {
    setFolderUploadInitialPath(path);
    setIsFolderUploadOpen(true);
  }, []);

  // Per-drive sync status is owned by Rust and pushed via the
  // `useDriveStatuses` hook mounted in `SyncEventLogger`. The previous
  // global engine-status atom and its mount-time race are gone.

  // HCFS sync integration
  const {
    setupAndInitialize,
    isInitializing,
    mnemonicToBackup,
    clearMnemonicBackup,
  } = useHcfsSync();

  const [showHcfsSetup, setShowHcfsSetup] = useState(false);
  const [showMnemonicBackup, setShowMnemonicBackup] = useState(false);

  // Sync folder labels from the query data
  const syncFolderLabels = useMemo(() => {
    if (regularFilesData && "syncFolderLabels" in regularFilesData) {
      return (
        (regularFilesData as { syncFolderLabels?: string[] })
          .syncFolderLabels ?? []
      );
    }
    return [];
  }, [regularFilesData]);

  // Label → display name is derived from driveStatusesAtom (the
  // per-drive source of truth, mirrored from Rust by useDriveStatuses).
  // Used by the SyncFolderBreadcrumb to render the folder name segment.
  const driveStatuses = useAtomValue(driveStatusesAtom);
  const labelDisplayNames = useMemo(() => {
    const names: Record<string, string> = {};
    for (const [label, entry] of driveStatuses.entries()) {
      names[label] = entry.folderName;
    }
    return names;
  }, [driveStatuses]);

  const drivePathsByLabel = useMemo(() => {
    const paths: Record<string, string> = {};
    for (const [label, entry] of driveStatuses.entries()) {
      if (entry.path) {
        paths[label] = entry.path;
      }
    }
    return paths;
  }, [driveStatuses]);

  // ── Nested folder browsing (URL-param driven) ──────────────────────────────
  //
  // When the user clicks a folder row in DriveContent, NameCell builds a
  // `/files?folderName=…&subFolderPath=…&folderSource=…` URL via <Link>.
  // The legacy FolderView page used to handle that URL on a separate route;
  // it's now collapsed into DriveContainer so the breadcrumb + filters keep
  // working consistently with the root drive view. Persistence rules
  // (only the top-level sync folder label is saved to user prefs) are
  // preserved — nested navigation never calls `saveActiveSyncFolderLabel`.
  const router = useRouter();
  const { getParam } = useUrlParams();
  const urlFolderName = getParam("folderName");
  const urlMainFolderActualName = getParam("mainFolderActualName");
  const urlSubFolderPath = getParam("subFolderPath");
  const urlFolderSource = getParam("folderSource");
  // "Open this folder", handed over from another page (Settings). See
  // `driveFolderRoute`.
  const urlOpenLabel = getParam("openLabel");
  const urlOpenRemote = getParam("openRemote") === "1";
  // …and, for a shared drive, the name its browse label stands for
  // (`sharedDriveRoute`).
  const urlOpenName = getParam("openName");
  // …and one level into it (a capture's "Show in folder" → Captures).
  const urlOpenSubfolder = getParam("openSubfolder");
  // …and the file in it to point out ("Show in folder" on a capture's card
  // or a sync queue row).
  const urlOpenFile = getParam("openFile");
  // The subfolder to step into once the drive's rows have loaded. A ref, not
  // the param: the param is cleared as soon as the drive opens.
  const pendingSubfolderRef = useRef<PendingFolder | null>(null);
  // The file to point out once its folder is listed (`useDriveHighlight`).
  const [highlightRequest, setHighlightRequest] = useState<HighlightRequest | null>(null);
  const urlMainReqHash = getParam("mainReqHash");
  const isNested =
    !isRecentFiles &&
    isNestedFolderView({
      folderName: urlFolderName,
      subFolderPath: urlSubFolderPath,
    });

  // Tell the page which view is on screen, because it cannot work this out
  // for itself: opening a synced drive from the folder list is a state
  // change here, not a navigation, so the URL still reads `/files` inside a
  // drive. `isOnLocalView` is the folder list; `isNested` covers a link
  // opened straight into a subfolder, which arrives with `isOnLocalView`
  // still at its initial true.
  const setAtFolderList = useSetAtom(driveAtFolderListAtom);
  const atFolderList = isDriveFolderListView({
    isOnLocalView,
    isNested,
    isRecentFiles,
  });
  useEffect(() => {
    setAtFolderList(atFolderList);
  }, [atFolderList, setAtFolderList]);
  // Leaving the page hands the next visitor the view it will actually open
  // on, rather than whichever folder this visit ended in.
  useEffect(() => () => setAtFolderList(true), [setAtFolderList]);

  // Resolve which sync drive the nested URL points at. `folderSource` is the
  // local FS path the user navigated from, so we match it against
  // driveStatuses (Map<label, entry>) to back out the (label, syncPath) pair
  // — same logic the old FolderView used (synchronous, no IPC).
  const nestedDrive = useMemo(() => {
    if (!isNested) return null;
    // REMOTE drives (server-only, no local sync path) navigate with a
    // `remote://<label>` sentinel in folderSource — their folder rows carry
    // it as `source`, so every deeper folder click threads it through.
    const remoteLabel = remoteLabelFromSource(urlFolderSource);
    if (remoteLabel) {
      return { label: remoteLabel, syncPath: "", remote: true };
    }
    if (urlFolderSource) {
      for (const [label, entry] of driveStatuses) {
        if (entry.path && urlFolderSource.startsWith(entry.path)) {
          return { label, syncPath: entry.path, remote: false };
        }
      }
    }
    // Fallback: use the active sync folder label's entry if folderSource
    // is missing or doesn't match (e.g. cold deep-link from elsewhere).
    if (activeSyncFolderLabel) {
      const entry = driveStatuses.get(activeSyncFolderLabel);
      if (entry?.path) {
        return {
          label: activeSyncFolderLabel,
          syncPath: entry.path,
          remote: false,
        };
      }
    }
    return null;
  }, [isNested, urlFolderSource, driveStatuses, activeSyncFolderLabel]);

  // A REMOTE drive opened at its root. State-based (not URL-based) because
  // the root of a remote drive has no subfolder to put in the URL; deeper
  // levels switch to the normal nested URLs via the remote:// folderSource.
  // Display names for the shared drives browsed this session, keyed by their
  // synthetic label. Display-only, so a stale entry costs a breadcrumb
  // caption and never a wrong request.
  // Seeded from the URL on a page that keeps the drive there (`parent`), so
  // its first frame already shows the name rather than the label.
  const [sharedDriveNames, setSharedDriveNames] = useState<ReadonlyMap<string, string>>(
    () => {
      const label = initialSearchParams.get("openLabel");
      const name = parent ? browseNameFromUrl(label, initialSearchParams.get("openName")) : null;
      return label && name ? new Map([[label, name]]) : new Map();
    },
  );
  const [activeRemoteLabel, setActiveRemoteLabel] = useState<string | null>(
    initialView.remoteLabel,
  );
  const isRemoteRoot =
    !isRecentFiles && !isNested && !isOnLocalView && Boolean(activeRemoteLabel);
  const isRemoteView = isRemoteRoot || Boolean(nestedDrive?.remote);

  // Bumping this re-fetches the nested listing. Used by the Refresh button,
  // by upload-success callbacks, and by sync-completed window events so the
  // nested view stays in step with the rest of the app.
  const [nestedRefreshKey, setNestedRefreshKey] = useState(0);
  useEffect(() => {
    if (!isNested && !isRemoteView) return;
    const handler = () => setNestedRefreshKey((prev) => prev + 1);

    // Sync-cycle events are for LOCAL views only. An active sync
    // dispatches them every ~3s, and each bump would re-walk a remote
    // level's server pages for content a local sync cycle does not
    // change anyway.
    if (!isRemoteView) {
      window.addEventListener("sync_files_completed_changed", handler);
    }

    // In-app mutations are a different thing, and remote views DO need
    // them: a rename here is a server-side write the user just made, so
    // the listing is stale the moment it returns. Without this the row
    // kept its old name until the user navigated away and back, which
    // reads as the rename having silently failed.
    window.addEventListener(FILES_MUTATED_EVENT, handler);

    return () => {
      window.removeEventListener("sync_files_completed_changed", handler);
      window.removeEventListener(FILES_MUTATED_EVENT, handler);
    };
  }, [isNested, isRemoteView]);

  // One hook serves all three browse shapes: local nested, remote nested,
  // and the remote drive ROOT (state-based, subfolder = drive root).
  // Which remote drive an upload from this view belongs to — the same
  // label the listing below reads, so the two cannot point at different
  // folders.
  // The LOCAL counterpart of `isRemoteRoot`: a drive the user has opened
  // from the cards must win over the onboarding/cards screens, exactly as a
  // remote one does. `isSyncPathConfigured` only tracks whether a PRIVATE
  // sync path is selected, so an account whose drives are all shared or
  // browsed sits on the onboarding branch permanently — and opening one of
  // them re-rendered that same branch, which is what made those rows look
  // unclickable while remote rows worked.
  const isLocalDriveOpen =
    !isRecentFiles && !isNested && !isOnLocalView && Boolean(activeSyncFolderLabel);

  const remoteUploadLabel = nestedDrive?.label ?? (isRemoteRoot ? activeRemoteLabel : null);

  // Pagination for the browsed level, the console's shape: a page of rows
  // and a pager under them, instead of a list that grows as you scroll.
  //
  // It applies to the BROWSED listing only. A filter swaps the whole view to
  // a server-side search result (`useDriveScopedSearch` for a remote drive,
  // `useRecursiveFileSearch` for a local one), which spans every nested
  // folder and is not what this pages.
  const [browsePage, setBrowsePage] = useState(1);
  // Remembered across navigation and restarts: it used to be `useState`, so
  // leaving Drive for Overview and coming back put the reader on 20 again
  // with no indication why. The PAGE number stays local on purpose — which
  // slice of a folder is a moment, not a preference.
  const [browsePageSize, setBrowsePageSize] = useAtom(browsePageSizeAtom);

  // Sorting lives here, not in the table, because on a remote level the sort
  // is part of the REQUEST. The server orders the whole folder before paging
  // (`BrowseQuery.sort_by`/`sort_order`), which is the only way an order can
  // be right across page boundaries; a table sorting the rows it was handed
  // can only ever reorder one page.
  const [browseSorting, setBrowseSorting] = useState<SortingState>([]);
  const browseSort = useMemo(() => {
    const active = browseSorting[0];
    if (!active) return { sortBy: undefined, sortDir: undefined } as const;
    return {
      sortBy: BROWSE_SORT_FIELD[active.id],
      sortDir: (active.desc ? "desc" : "asc") as "asc" | "desc",
    };
  }, [browseSorting]);

  // A new sort re-orders the whole folder, so page 4 of the old order means
  // nothing in the new one.
  const handleBrowseSortingChange = useCallback((next: SortingState) => {
    setBrowseSorting(next);
    setBrowsePage(1);
  }, []);

  // Page 1 whenever the level changes. Landing on page 4 of a folder the user
  // just opened shows them a window they did not ask for, and for a folder
  // with fewer pages than that it shows them nothing at all.
  const browseLevelKey = `${remoteUploadLabel ?? ""}::${isNested ? urlSubFolderPath || "" : ""}`;
  const lastBrowseLevelRef = useRef(browseLevelKey);
  if (lastBrowseLevelRef.current !== browseLevelKey) {
    lastBrowseLevelRef.current = browseLevelKey;
    if (browsePage !== 1) setBrowsePage(1);
  }

  // Open drive + folder location for search/filter reset (console #920).
  // Includes the cards/local view and the active sync label so switching
  // drives clears the same way as diving into a nested folder.
  const searchScopeKey = `${activeSyncFolderLabel ?? ""}|${activeRemoteLabel ?? ""}|${browseLevelKey}|${isOnLocalView}`;
  const lastSearchScopeRef = useRef(searchScopeKey);
  useEffect(() => {
    if (lastSearchScopeRef.current === searchScopeKey) return;
    lastSearchScopeRef.current = searchScopeKey;
    clearSearchAndFilters();
  }, [searchScopeKey, clearSearchAndFilters]);

  // Changing the size changes which rows page 1 holds, so the reader is put
  // back on it rather than left on a page number that now means something
  // else (or no longer exists).
  const handleBrowsePageSizeChange = useCallback((size: number) => {
    setBrowsePageSize(size);
    setBrowsePage(1);
  }, []);

  // Derived from the label, never held beside it: a navigation that cleared
  // one and not the other would browse the next drive under somebody else's
  // namespace. See `sharedDriveLabel.ts`.
  const browsedSharedDrive = parseSharedDriveLabel(remoteUploadLabel);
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
  const isStorageFull = !uploadsGoToSharedDrive && ownStorageFull;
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

  const nestedListing = useNestedFolderListing({
    accountId: polkadotAddress,
    syncPath: nestedDrive?.syncPath ?? null,
    subfolder: isNested ? urlSubFolderPath || null : null,
    label: remoteUploadLabel,
    sharedDrive: browsedSharedDrive,
    refreshKey: nestedRefreshKey,
    enabled: isNested || isRemoteRoot,
    remote: isRemoteView,
    page: browsePage,
    pageSize: browsePageSize,
    sortBy: browseSort.sortBy,
    sortDir: browseSort.sortDir,
  });

  const refreshNestedListing = useCallback(() => {
    setNestedRefreshKey((prev) => prev + 1);
  }, []);

  // `isLoading` (computed after `useFilteredFiles` below so it can fold in
  // `isFiltering`) branches across the three view modes — recent files, nested
  // browsing, root drive — and surfaces the skeleton only on first load. The
  // background-fetch flags are no longer tracked here: background refetches are
  // intentionally silent (see the manual-refresh handling below).

  // The refresh icon's spin is owned by `RefreshButton` itself: any click shows
  // a fixed-duration spinner (the manual refetch is a local IPC that resolves
  // too fast to otherwise see), and a background refetch never clicks it — so it
  // stays silent. We therefore don't drive `refetching` from any fetch flag.

  // On a MANUAL refresh we also want the files table/card to show their
  // skeleton — not just the icon. The refetch resolves in tens of ms, so we
  // hold this flag for a fixed window and OR it into `isLoading` below. Only a
  // user click sets it (see `refetchUserFiles` wiring), so background sync
  // refetches stay silent.
  const [isManualRefreshing, setIsManualRefreshing] = useState(false);
  const manualRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  useEffect(
    () => () => {
      if (manualRefreshTimerRef.current) {
        clearTimeout(manualRefreshTimerRef.current);
      }
    },
    [],
  );

  // Get the appropriate data based on view mode
  const allData = useMemo(() => {
    if (isRecentFiles) {
      return recentFilesData || [];
    }
    if (isNested || isRemoteRoot) {
      return nestedListing.data;
    }
    if (regularFilesData?.files) {
      return regularFilesData.files.filter((file) => !file.deleted);
    }
    return [];
  }, [
    isRecentFiles,
    isNested,
    isRemoteRoot,
    nestedListing.data,
    recentFilesData,
    regularFilesData?.files,
  ]);

  // Prune the list down to the private-files universe the files page
  // displays. The folder-tab cut is delegated to Rust's filter along with
  // every other filter — keeping the type cut here keeps recents vs.
  // private as a TS-owned concern (it's part of *which view* the user
  // picked, not a filter the chip UI exposes). Nested listings are already
  // pre-scoped to one private sync drive so the type cut would be a no-op.
  const allFilteredData = useMemo(() => {
    if (isRecentFiles || isNested || isRemoteRoot) return allData;
    return allData.filter(
      (file) => (file.type?.toLowerCase() || "") === "private",
    );
  }, [allData, isRecentFiles, isNested, isRemoteRoot]);

  // Rust owns the filter chain — search, type, date, size, folder tab.
  // `useFilteredFiles` debounces fast typing so we don't IPC per keystroke.
  // In nested mode the listing is already scoped to one folder, so
  // `folderTab` is null (no second-pass label filter needed).
  // `isFiltering` is true while the IPC for the current inputs hasn't
  // landed yet — folded into the loading derivation below so transitions
  // like nested→root or sync-folder switches show the skeleton instead
  // of the previous filter result.
  // `fileExtensionsCriteria` MUST be memoised on the single selected
  // extension — otherwise `[filterState.fileExtension]` would be a new
  // array on every render, the downstream `currentInputs` useMemo in
  // `useFilteredFiles` / `useRecursiveFileSearch` would invalidate, and
  // `isFetching` would never settle to `false` (the symptom: picking a
  // file-type filter pinned the page in a permanent loading state).
  const fileExtensionsCriteria = useMemo(
    () => (filterState.fileExtension ? [filterState.fileExtension] : undefined),
    [filterState.fileExtension],
  );

  // Recursive cross-folder search — fires only when an active filter is
  // set AND we have a real drive context (root view of a drive or a
  // nested folder under it). Matches the web console's `/search_files`
  // behaviour: results are a flat list of leaf files spanning every
  // nested folder under the drive (scoped to `subfolder` when nested).
  //
  // Recent Files is excluded because its dataset is already a synthetic
  // cross-drive merge — running another recursive search on top would
  // be misleading. The drive root and nested-folder paths share the
  // same hook so the user gets identical deep-search behaviour at any
  // depth.
  // Remote drives are excluded: the recursive search IPC walks the LOCAL
  // disk, which a server-only drive has nothing on — filtering falls back
  // to the in-memory pass over the current listing level.
  const recursiveSearchLabel =
    isRecentFiles || isRemoteView
      ? null
      : isNested
        ? (nestedDrive?.label ?? null)
        : activeSyncFolderLabel;
  const recursiveSearchSubfolder = isNested ? (urlSubFolderPath ?? null) : null;

  // The Excluded chip is only worth offering on a drive that actually
  // excludes something. `recursiveSearchLabel` is already the LOCAL drive
  // in view (null on a remote drive or Recent Files), which is exactly
  // where exclusions can exist.
  const hasExclusions = useHasExclusions(recursiveSearchLabel);
  const showExcludedFilter = shouldOfferExcludedFilter({
    driveLabel: recursiveSearchLabel,
    hasExclusions,
    excludedOnly: filterState.excludedOnly,
  });
  const hasActiveSearchOrFilter = filterCriteriaAreActive({
    searchTerm,
    fileExtension: filterState.fileExtension,
    dateRange: filterState.dateRange,
    fileSizes: filterState.fileSizes,
    excludedOnly: filterState.excludedOnly,
    uploadedBy: filterState.uploadedBy,
  });
  const useRecursiveResults = shouldUseRecursiveSearch({
    hasActiveSearchOrFilter,
    recursiveSearchLabel,
    isRecentFiles,
  });

  const { data: inMemoryFilteredData, isFiltering } = useFilteredFiles(
    allFilteredData,
    {
      searchTerm,
      fileExtensions: fileExtensionsCriteria,
      dateRange: filterState.dateRange,
      fileSizes: filterState.fileSizes,
      folderTab:
        isRecentFiles || isNested || isRemoteRoot
          ? null
          : activeSyncFolderLabel,
    },
    150,
    !useRecursiveResults,
  );
  // Same memoisation discipline as `fileExtensionsCriteria` — the
  // criteria object itself needs a stable identity across renders so
  // the hook's internal `useMemo` for `currentInputs` doesn't drift,
  // which would otherwise keep `isFetching: true` forever.
  const recursiveCriteria = useMemo(
    () => ({
      searchTerm,
      fileExtensions: fileExtensionsCriteria,
      dateRange: filterState.dateRange,
      fileSizes: filterState.fileSizes,
      excludedOnly: filterState.excludedOnly,
      uploadedBy: filterState.uploadedBy,
    }),
    [
      searchTerm,
      fileExtensionsCriteria,
      filterState.dateRange,
      filterState.fileSizes,
      filterState.excludedOnly,
      filterState.uploadedBy,
    ],
  );

  // A browsed drive searches the server instead — see
  // `shouldUseDriveScopedSearch`. "Added by" also forces server search
  // on a synced shared drive, because attribution is not on local disk.
  const scopedSearchLabel =
    remoteUploadLabel ?? activeSyncFolderLabel ?? activeRemoteLabel ?? null;
  const useRemoteSearch = shouldUseDriveScopedSearch({
    hasActiveSearchOrFilter,
    isRemoteView,
    remoteLabel: remoteUploadLabel,
    isRecentFiles: Boolean(isRecentFiles),
    uploadedBy: filterState.uploadedBy,
    driveLabel: scopedSearchLabel,
  });
  const searchTermTooShort = shouldHintSearchTermTooShort({
    usesDriveScopedSearch: useRemoteSearch,
    searchTerm,
    fileExtension: filterState.fileExtension,
    uploadedBy: filterState.uploadedBy,
  });
  const { data: remoteSearchResults, isFetching: isRemoteSearching } =
    useDriveScopedSearch({
      accountId: polkadotAddress,
      label: scopedSearchLabel,
      criteria: recursiveCriteria,
      enabled: useRemoteSearch,
    });

  const { data: recursiveResults, isFetching: isRecursiveSearching } =
    useRecursiveFileSearch({
      accountId: polkadotAddress,
      label: recursiveSearchLabel,
      subfolder: recursiveSearchSubfolder,
      criteria: recursiveCriteria,
      enabled: hasActiveSearchOrFilter && !isRecentFiles && !useRemoteSearch,
    });

  // When the recursive search is active (filter set + drive context),
  // show its flat result; otherwise fall back to the in-memory filter
  // applied to the current level's listing. This is the console-parity
  // behaviour the user asked for: filters reach across every nested
  // folder instead of stopping at the rows currently loaded in memory.
  // Rust already asks the server for exactly the rows the chosen "Added by"
  // covers (the owner is two queries, merged). Checking them here against
  // the column's own rule means a row is never listed under a person the
  // column would not name, whatever the server sent.
  const uploaderFilteredSearchResults = useMemo(
    () =>
      filterState.uploadedBy
        ? remoteSearchResults.filter((f) =>
            matchesUploader(f, filterState.uploadedBy, {
              sessionSs58: polkadotAddress ?? undefined,
              driveOwnerSs58: addedByOwnerSs58,
            }),
          )
        : remoteSearchResults,
    [remoteSearchResults, filterState.uploadedBy, polkadotAddress, addedByOwnerSs58],
  );
  const filteredData = useRemoteSearch
    ? uploaderFilteredSearchResults
    : useRecursiveResults
      ? recursiveResults
      : inMemoryFilteredData;

  // How many pages the browsed level has, and whether a pager is warranted.
  // `totalCount` is the level's own size: the server's count for a remote
  // drive, the listing's length for a local one. A filter is excluded
  // because the view is then a search result, not this level.
  //
  // It covers the drive ROOT as well as a folder inside one. The root was
  // excluded before, which is why the main Drive page had no pager at all
  // and still grew as the reader scrolled.
  const browsePagingActive = !isRecentFiles && !hasActiveSearchOrFilter;
  // Stable identity, so a paged view does not hand the memoized table a new
  // `loadMore` every render and defeat its row memo.
  const noopLoadMore = useCallback(() => {}, []);
  // A remote level is paged by the SERVER, so its count comes from there and
  // the rows in hand are already the page. Everything else arrives whole and
  // is counted and sliced here.
  const browsePagedOnServer = browsePagingActive && isRemoteView;

  // Rows a delete or a move took away leave the list at once, before the
  // listing is read again (`pendingRemovals`); a failure brings them back.
  const pendingRemovals = useAtomValue(pendingRemovalsAtom);
  const removalNow = useRemovalClock(pendingRemovals);
  const removalFolder = isNested ? urlSubFolderPath || "" : "";
  const statusFilteredData = useMemo(() => {
    const shown = filterState.excludedOnly
      ? filteredData.filter((file) => isExcludedSyncStatus(file.syncStatus))
      : filteredData;
    return withoutPendingRemovals(
      shown,
      pendingRemovals,
      (file) => ({ label: file.label, path: driveRelativePathFor(file, removalFolder) }),
      removalNow,
    );
  }, [filteredData, filterState.excludedOnly, pendingRemovals, removalNow, removalFolder]);

  // How big the level is. A server-paged remote level reports its own size;
  // every other view holds all of its rows, so the list IS the count.
  const browseTotalItems = browsePagedOnServer
    ? nestedListing.totalCount
    : statusFilteredData.length;
  const browseTotalPages = Math.max(
    1,
    Math.ceil(browseTotalItems / Math.max(1, browsePageSize)),
  );
  // Not simply `totalPages > 1`: the size control lives inside the pager, so
  // that rule left a reader who picked 50 stranded on it the moment a folder
  // fitted on one page. See `shouldShowBrowsePager`.
  const showBrowsePager = shouldShowBrowsePager({
    pagingActive: browsePagingActive,
    totalPages: browseTotalPages,
    pageSize: browsePageSize,
  });

  // The rows for the page on screen.
  //
  // A server-paged level already holds exactly them. Everything else is
  // sliced here, and this is the ONLY slice: the listing hook returns local
  // levels whole for precisely this reason.
  const browsePageRows = useMemo(() => {
    if (!browsePagingActive) return null;
    if (browsePagedOnServer) return statusFilteredData;
    const start = (browsePage - 1) * browsePageSize;
    return statusFilteredData.slice(start, start + browsePageSize);
  }, [
    browsePagingActive,
    browsePagedOnServer,
    statusFilteredData,
    browsePage,
    browsePageSize,
  ]);

  // Where the page begins inside the SORTED level.
  //
  // The table sorts the whole level and renders a window of it, so it needs
  // the window's start, not just its length. A server-paged remote level is
  // handed only its own page as `allFiles`, so that window starts at 0.
  const browseWindowStart =
    !browsePagingActive || browsePagedOnServer
      ? 0
      : (browsePage - 1) * browsePageSize;

  // A page that no longer exists (files deleted, a smaller page size, a
  // filter cleared) would render empty with a pager pointing past the end.
  useEffect(() => {
    if (browsePagingActive && browsePage > browseTotalPages) {
      setBrowsePage(browseTotalPages);
    }
  }, [browsePagingActive, browsePage, browseTotalPages]);

  // Folded into `isLoading` so transitions where the underlying dataset
  // swaps — nested→root navigation, switching `activeSyncFolderLabel`
  // from the Local cards — surface the skeleton instead of the previous
  // filter result during the ~150ms debounce + IPC window.
  // `isRecursiveSearching` / `isRemoteSearching` cover the two cross-folder
  // filter paths (local disk, and the server for a browsed drive): the user
  // typed into search and we're still waiting on the new IPC. Folding it
  // in keeps the loading shell consistent whether the active filter
  // path is in-memory or recursive.
  const isLoading =
    isManualRefreshing ||
    (isRecentFiles
      ? isRecentFilesLoading || isFiltering
      : isNested || isRemoteRoot
        ? nestedListing.isLoading || isFiltering || isRecursiveSearching || isRemoteSearching
        : isRegularFilesLoading || isFiltering || isRecursiveSearching || isRemoteSearching);

  // Infinite scroll state for list and card views. Cheap keyFn (no row
  // serialization) so the source-changed check stays O(1) during sync refetches.
  const { visibleData, hasMore, loadMore, resetScroll } = useInfiniteScroll(
    statusFilteredData,
    (f) =>
      `${f.label ?? ""}::${f.actualFileName ?? f.arionHash}::${f.lastChargedAt}`,
  );

  // Remote views chain TWO pagination layers behind one scroll sentinel:
  // first the in-memory render window walks the rows already fetched, then —
  // once that window is exhausted — the next SERVER page is fetched and
  // appended (console/mobile-style lazy loading). Local views only ever have
  // the first layer.
  //
  // Destructured ONCE: the hook returns a fresh object every render, and
  // using it whole as a dependency handed the memoized FilesTable a new
  // `loadMore` prop per render (defeating its memo — every unrelated
  // container re-render repainted all visible rows) and re-armed the
  // prefetch effect below on every render. The destructured pieces are
  // referentially stable (useCallback / primitives).
  const {
    hasMore: remoteListingHasMore,
    loadMore: remoteListingLoadMore,
    isLoadingMore: remoteIsLoadingMore,
  } = nestedListing;
  const remoteHasMore = isRemoteView && remoteListingHasMore;
  const effectiveHasMore = hasMore || remoteHasMore;

  // "Show in folder" → point the file out once its folder is listed.
  //
  // Which page holds it depends on the order the level is SHOWN in. A local
  // level in list view is sorted by the table (its comparators live there),
  // so the table reports that order while a request is pending; the card
  // view shows the level unsorted; a server-paged level is the page in hand
  // and Rust walks the server's pages to find the one that lists it.
  const [tableOrder, setTableOrder] = useState<{
    source: readonly FormattedUserFile[];
    rows: readonly FormattedUserFile[];
  } | null>(null);
  const handleSortedLevel = useCallback(
    (source: readonly FormattedUserFile[], rows: readonly FormattedUserFile[]) =>
      setTableOrder({ source, rows }),
    [],
  );
  const needsTableOrder = viewMode === "list" && !browsePagedOnServer;
  const tableOrderReady = !needsTableOrder || tableOrder?.source === statusFilteredData;
  const highlightOrdered =
    needsTableOrder && tableOrder?.source === statusFilteredData
      ? tableOrder.rows
      : statusFilteredData;
  const clearHighlightRequest = useCallback(() => {
    setHighlightRequest(null);
    setTableOrder(null);
  }, []);
  const refreshHighlightListing = useCallback(() => {
    if (isNested || isRemoteRoot) refreshNestedListing();
    else void refetchUserFiles();
  }, [isNested, isRemoteRoot, refreshNestedListing, refetchUserFiles]);
  const highlightSubfolder = isNested ? (urlSubFolderPath ?? "") : "";
  const locateHighlight = useCallback(
    (name: string) =>
      invoke<number | null>("locate_remote_folder_entry", {
        accountId: polkadotAddress,
        label: remoteUploadLabel ?? "",
        subfolder: highlightSubfolder,
        name,
        pageSize: browsePageSize,
        sortBy: browseSort.sortBy ?? null,
        sortOrder: browseSort.sortDir ?? null,
        ownerSs58: browsedSharedDrive?.ownerSs58 ?? null,
        folderHash: browsedSharedDrive?.folderHash ?? null,
      }),
    [
      polkadotAddress,
      remoteUploadLabel,
      highlightSubfolder,
      browsePageSize,
      browseSort.sortBy,
      browseSort.sortDir,
      browsedSharedDrive?.ownerSs58,
      browsedSharedDrive?.folderHash,
    ],
  );
  useDriveHighlight({
    request: highlightRequest,
    onDone: clearHighlightRequest,
    level: { label: filterDriveLabel, folder: isRecentFiles || isOnLocalView ? null : highlightSubfolder },
    ready: !isLoading && tableOrderReady && pendingSubfolderRef.current === null,
    ordered: highlightOrdered,
    rendered: browsePageRows ?? visibleData,
    serverPaged: browsePagedOnServer,
    paged: browsePagingActive,
    page: browsePage,
    pageSize: browsePageSize,
    setPage: setBrowsePage,
    refresh: refreshHighlightListing,
    locate: locateHighlight,
  });
  const effectiveLoadMore = useCallback(() => {
    if (hasMore) {
      loadMore();
      return;
    }
    if (remoteHasMore) {
      // `loadMore` with nothing buffered arms the render window to grow when
      // the fetched page appends — without it the page lands entirely beyond
      // the window, nothing paints, and (since the sentinel fires only on
      // enter transitions) pagination stalls until the user jiggles the
      // scroll.
      loadMore();
      remoteListingLoadMore();
    }
  }, [hasMore, loadMore, remoteHasMore, remoteListingLoadMore]);

  // PREFETCH: keep roughly one server page of un-rendered buffer ahead of the
  // scroll position, so reaching the bottom appends instantly instead of
  // waiting a round-trip at every page boundary. The hook's single-flight
  // latch + failure cooldown make redundant calls free.
  //
  // The buffer is measured against the UNFILTERED fetched rows on purpose:
  // measuring the filtered set turned an active search over a large level
  // into an unbounded chain-fetch (few matches ⇒ buffer never fills ⇒ every
  // page completion immediately pulled the next — thousands of requests).
  // With a filter active the unfiltered buffer fills after one page and
  // prefetch idles; explicit scrolling still pages via the sentinel.
  const remoteBuffered = nestedListing.data.length - visibleData.length;
  useEffect(() => {
    if (!remoteHasMore) return;
    if (remoteBuffered < 50) {
      remoteListingLoadMore();
    }
  }, [remoteHasMore, remoteBuffered, remoteListingLoadMore]);

  // Batch update helper to prevent multiple rapid filter updates
  const updateFilters = useCallback(
    (updates: Partial<typeof filterState>) => {
      setFilterState((prev) => ({
        ...prev,
        ...updates,
        lastUpdated: Date.now(),
      }));
      // Always reset scroll position when filters change
      resetScroll();
    },
    [resetScroll],
  );

  // Update active filters when filter settings change
  useEffect(() => {
    const uploadedByLabel = filterState.uploadedBy
      ? addedByOptions.find((o) => o.ss58 === filterState.uploadedBy)?.label
      : undefined;
    const newActiveFilters = generateActiveFilters(
      filterState.fileExtension,
      filterState.dateRange,
      filterState.fileSize,
      filterState.fileSizes,
      filterState.excludedOnly,
      filterState.uploadedBy,
      uploadedByLabel,
    );
    setActiveFilters(newActiveFilters);
  }, [
    filterState.fileExtension,
    filterState.dateRange,
    filterState.fileSize,
    filterState.fileSizes,
    filterState.excludedOnly,
    filterState.uploadedBy,
    filterState.lastUpdated,
    addedByOptions,
  ]);

  // Reset scroll when filters or folder tab change
  useEffect(() => {
    resetScroll();
  }, [
    searchTerm,
    filterState.fileExtension,
    filterState.dateRange,
    filterState.fileSize,
    filterState.fileSizes,
    filterState.excludedOnly,
    filterState.lastUpdated,
    activeSyncFolderLabel,
    resetScroll,
  ]);

  // Handle removing a filter chip from the bar above the table.
  // Each filter type clears its own slice of state; the chip generator
  // keeps the chip-type strings stable across the codebase via
  // `ActiveFilter['type']`, so this switch is the one place that needs
  // to map them back to state mutations.
  const handleRemoveFilter = useCallback(
    (filter: ActiveFilter) => {
      const updates: Partial<typeof filterState> = {};
      switch (filter.type) {
        case "fileExtension":
          updates.fileExtension = undefined;
          break;

        case "dateRange":
          updates.dateRange = undefined;
          break;

        case "fileSize":
          // Remove specific file size from the array
          const sizeValue = parseInt(filter.value);
          updates.fileSizes = filterState.fileSizes.filter(
            (size: number) => size !== sizeValue,
          );
          break;

        case "excludedOnly":
          updates.excludedOnly = false;
          break;

        case "uploadedBy":
          updates.uploadedBy = undefined;
          break;
      }

      updateFilters(updates);
    },
    [filterState.fileSizes, updateFilters],
  );

  // Header size figure:
  //   - active folder: raw per-drive bytes from the Rust aggregator. Raw
  //     (not CID-deduplicated) is intentional — it matches what the user
  //     sees in the folder's rows. See 2026-04-17-folder-tab-stats-fix.md.
  //   - fallback (no active folder, e.g. mid-bootstrap): keep the indexer
  //     value so it stays consistent with the Home page / Available
  //     Credits numbers.
  // Label is "Drive size:" vs "Storage Used:" — see `storageLabel` above.
  const formattedStorageSize = useMemo(() => {
    if (isRecentFiles) return "";

    if (activeSyncFolderLabel) {
      const bytes =
        regularFilesData?.labelStats?.[activeSyncFolderLabel]?.totalBytes ?? 0;
      return formatBytes(bytes, 2);
    }

    if (remoteStorageStats?.totalBytes) {
      return formatBytes(remoteStorageStats.totalBytes, 2);
    }

    if (isDriveStatsError) {
      return "—";
    }

    return "0 B";
  }, [
    isRecentFiles,
    activeSyncFolderLabel,
    regularFilesData?.labelStats,
    remoteStorageStats,
    isDriveStatsError,
  ]);

  // Handle search input change
  const handleSearchChange = useCallback((value: string) => {
    setSearchTerm(value);
  }, []);

  // Handle filter changes using atomic state updates
  const handleFileExtensionChange = useCallback(
    (extension: FileExtension | undefined) => {
      updateFilters({ fileExtension: extension });
    },
    [updateFilters],
  );

  const handleDateRangeChange = useCallback(
    (range: DateRange | undefined) => {
      updateFilters({ dateRange: range });
    },
    [updateFilters],
  );

  const handleFileSizesChange = useCallback(
    (sizes: number[]) => {
      updateFilters({ fileSizes: sizes });
    },
    [updateFilters],
  );

  const handleExcludedOnlyChange = useCallback(
    (excludedOnly: boolean) => {
      updateFilters({ excludedOnly });
    },
    [updateFilters],
  );

  const handleUploadedByChange = useCallback(
    (uploadedBy: string | undefined) => {
      updateFilters({ uploadedBy });
    },
    [updateFilters],
  );

  // Load private sync path (with stale-request cancellation)
  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        setIsLoadingPrivatePath(true);
        const result = await getPrivateSyncPath(polkadotAddress || undefined);
        if (!cancelled) {
          setSelectedPrivateFolderPath(result?.path ?? null);
        }
      } catch (err) {
        console.error("Failed to load private sync folder:", err);
        if (!cancelled) {
          setSelectedPrivateFolderPath(null);
        }
      } finally {
        if (!cancelled) {
          setIsLoadingPrivatePath(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [polkadotAddress]);

  // Reload sync path when sync is configured from another component/page
  // (e.g., user sets up sync on Files page, then navigates to Home)
  useEffect(() => {
    if (!isSyncConfigured || !polkadotAddress) return;
    // Only reload if we don't already have a path (avoids redundant fetches)
    if (selectedPrivateFolderPath) return;

    let cancelled = false;

    (async () => {
      try {
        setIsLoadingPrivatePath(true);
        const result = await getPrivateSyncPath(polkadotAddress);
        if (!cancelled) {
          setSelectedPrivateFolderPath(result?.path ?? null);
        }
      } catch {
        // Ignore — initial load will handle errors
      } finally {
        if (!cancelled) {
          setIsLoadingPrivatePath(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSyncConfigured, polkadotAddress]);

  // Check if sync path is configured
  useEffect(() => {
    if (isRecentFiles) {
      setIsCheckingSyncPath(false);
      return;
    }

    const checkSyncPath = async () => {
      try {
        setIsCheckingSyncPath(true);

        // Wait for private path to finish loading
        if (isLoadingPrivatePath) {
          return; // Don't check yet, still loading
        }

        const syncPath = selectedPrivateFolderPath;

        setIsSyncPathConfigured(syncPath !== null && syncPath !== undefined);
      } catch (error) {
        console.error(`Failed to check private sync path:`, error);
        setIsSyncPathConfigured(false);
      } finally {
        setIsCheckingSyncPath(false);
      }
    };

    checkSyncPath();
  }, [selectedPrivateFolderPath, isRecentFiles, isLoadingPrivatePath]);

  const refreshUserFilesCallback = useCallback(() => {
    refetchUserFiles();
  }, [refetchUserFiles]);

  const refreshRecentFilesCallback = useCallback(() => {
    refetchRecentFiles();
  }, [refetchRecentFiles]);

  // Handle sync started from onboarding (folder added or remote folder
  // synced). `newLabel` lets us auto-land in the freshly added folder
  // instead of leaving the user on the Local cards view — the breadcrumb
  // model has no "All" placeholder so we need a concrete active folder.
  const handleOnboardingSyncStarted = useCallback(
    async (newLabel?: string) => {
      if (!polkadotAddress) return;
      // Reload sync paths so we pick up the newly added folder
      try {
        const result = await getPrivateSyncPath(polkadotAddress);
        setSelectedPrivateFolderPath(result?.path ?? null);
      } catch {
        // Ignore — we still want to mark as configured
      }
      setIsSyncPathConfigured(true);
      setShowPrivateStartSyncingSelector(false);
      if (newLabel) {
        // Mark as pending BEFORE the state set so the reconcile effect (which
        // reruns synchronously on the change) sees the guard and doesn't
        // clobber the new label against the not-yet-refreshed labels list.
        pendingActiveLabelRef.current = newLabel;
        setActiveSyncFolderLabel(newLabel);
        setIsOnLocalView(false);
      }
      triggerSyncPathRefresh((prev) => prev + 1);
      refetchUserFiles();
    },
    [polkadotAddress, triggerSyncPathRefresh, refetchUserFiles],
  );

  const handleHcfsSetupComplete = useCallback(
    async (result: { serverUrl: string; password: string }) => {
      if (!polkadotAddress) return;

      try {
        const mnemonic = (await getMnemonic()) ?? undefined;
        const initResult = await setupAndInitialize(
          polkadotAddress,
          "default",
          result.serverUrl,
          result.password,
          mnemonic ?? undefined,
        );

        setShowHcfsSetup(false);

        if (initResult) {
          toast.success("Sync folder set — syncing started!");
          // Mark sync path as configured and hide selectors so files view shows
          setIsSyncPathConfigured(true);
          setShowPrivateStartSyncingSelector(false);
          // Directly reload path so local state updates immediately
          try {
            const pathResult = await getPrivateSyncPath(polkadotAddress);
            setSelectedPrivateFolderPath(pathResult?.path ?? null);
          } catch {
            // Will be retried by triggerSyncPathRefresh effect
          }
          // Refresh file list to show the synced files
          refetchUserFiles();
          // Signal other components about the change
          triggerSyncPathRefresh((prev) => prev + 1);

          if (initResult.mnemonic) {
            setShowMnemonicBackup(true);
          }
        }
      } catch (err) {
        console.error("Failed to setup HCFS:", err);
        toast.error("Sync setup failed. Please try again.");
      }
    },
    [
      polkadotAddress,
      setupAndInitialize,
      getMnemonic,
      refetchUserFiles,
      triggerSyncPathRefresh,
    ],
  );

  const handleMnemonicBackupConfirm = useCallback(() => {
    setShowMnemonicBackup(false);
    clearMnemonicBackup();
  }, [clearMnemonicBackup]);

  // Navigation to settings
  const handleNavigateToSettings = useCallback(() => {
    router.push("/settings?section=sync");
  }, [router]);

  // Handle start syncing button click
  const handleStartSyncing = useCallback(() => {
    // If not on /files page, navigate to settings instead
    if (isRecentFiles) {
      handleNavigateToSettings();
      return;
    }

    // If on /files page, show the sync folder selector
    setShowPrivateStartSyncingSelector(true);
  }, [isRecentFiles, handleNavigateToSettings]);

  // Context menu handlers. When storage is blocked the menu items are
  // disabled (no dialog). Drag-and-drop still explains via requireUploadRoom.
  const handleContextUploadFile = useCallback(() => {
    if (isStorageFull) return;
    void addButtonRef.current?.open();
  }, [isStorageFull]);

  const handleContextAddFolder = useCallback(async () => {
    if (isStorageFull) return;
    if (!(await requireUploadRoom("folder-upload", false, filterDriveLabel))) {
      return;
    }
    setFolderUploadInitialPath(undefined);
    setIsFolderUploadOpen(true);
  }, [requireUploadRoom, isStorageFull, filterDriveLabel]);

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

  // Breadcrumb / Local-view navigation handlers.
  //
  // The drive's "Local" cards view (DriveOnboarding) is the new home for
  // per-folder actions (pause / resume / remove / delete-from-server /
  // browse contents) — the old tab right-click menu is gone. Those flows
  // are still wired inside DriveOnboarding via LocalFoldersSection's
  // action menu, so removing them from here does not lose functionality.
  //
  // When the user clicks "Local" while inside a nested URL, we also have to
  // drop the nested query string — otherwise the page would re-mount into
  // nested mode immediately. Same for the sync-folder breadcrumb segment
  // and the deeper nested-segment jumps below.
  const handleNavigateToLocalView = useCallback(() => {
    if (pinned) {
      // A pinned page has no folder list: "back to all folders" is the
      // pinned drive's root.
      if (pinned.remote) {
        setActiveRemoteLabel(pinned.label);
      } else {
        setActiveSyncFolderLabel(pinned.label);
        setActiveRemoteLabel(null);
      }
      setIsOnLocalView(false);
      if (isNested) router.push(basePath);
      return;
    }
    if (parent) {
      // Opened from another page (Shared Drives): the root crumb and Back
      // from the drive's root go back to that page, not to Drive's folder
      // list. That page shows its list once the drive leaves the URL.
      router.push(parent.href);
      return;
    }
    setIsOnLocalView(true);
    setActiveRemoteLabel(null);
    if (isNested) {
      router.push(basePath);
    }
  }, [isNested, router, pinned, parent, basePath]);

  // Click on the top-level sync folder segment (e.g. "MyDrive" in
  // Local > MyDrive > Photos > 2024). Pops the user back to that drive's
  // root listing and persists it as the active folder.
  //
  // On the Drive page a drive's root is view state and the URL goes back to
  // the bare page; on a page with a `parent` the drive stays in the URL
  // (`driveRootHref`), or that page would show its list instead.
  const handleNavigateToSyncFolderRoot = useCallback(
    (label: string, remote = false, name?: string) => {
      const href = driveRootHref(driveRoute, { label, remote, name });
      if (remote) {
        // Back to the REMOTE drive's root: state-based (no nested URL).
        setActiveRemoteLabel(label);
        setIsOnLocalView(false);
        router.push(href);
        return;
      }
      pendingActiveLabelRef.current = label;
      setActiveSyncFolderLabel(label);
      setActiveRemoteLabel(null);
      setIsOnLocalView(false);
      router.push(href);
    },
    [router, driveRoute],
  );

  // Click on an intermediate nested segment. Rebuilds the URL so we
  // navigate to that exact sub-path inside the same sync drive.
  const handleNavigateToBreadcrumbSegment = useCallback(
    (segmentName: string, subPathTo: string) => {
      const params = new URLSearchParams();
      const parts = subPathTo.split("/").filter(Boolean);
      const mainFolder = parts[0] ?? segmentName;
      params.set("folderName", segmentName);
      params.set("folderActualName", segmentName);
      params.set("mainFolderActualName", mainFolder);
      params.set("subFolderPath", subPathTo);
      if (urlFolderSource) params.set("folderSource", urlFolderSource);
      if (urlMainReqHash) params.set("mainReqHash", urlMainReqHash);
      router.push(`${basePath}?${params.toString()}`);
    },
    [router, urlFolderSource, urlMainReqHash, basePath],
  );

  // Switch the active sync folder from a click on a LocalFoldersSection
  // card. Persisted so the next session resumes here.
  const handleSelectFolderFromCards = useCallback((label: string) => {
    pendingActiveLabelRef.current = label;
    setActiveSyncFolderLabel(label);
    setActiveRemoteLabel(null);
    setIsOnLocalView(false);
    // Opening a drive is an answer to "which folder?", so the Start
    // Syncing selector has served its purpose. Without this the selector
    // branch re-renders the same cards and the click reads as dead.
    setShowPrivateStartSyncingSelector(false);
  }, []);

  // Open a REMOTE (server-only) drive from its card row — the browsable
  // counterpart of `handleSelectFolderFromCards`, with the same
  const handleSelectRemoteFolderFromCards = useCallback((label: string) => {
    setActiveRemoteLabel(label);
    setIsOnLocalView(false);
  }, []);

  // Clicking "Drive" in the sidebar returns to the folder list from
  // wherever the user is — a folder, a nested subfolder, a remote drive.
  //
  // The Link points at the route this page already occupies, so Next does
  // not remount it and the view state survives; without this the click
  // did nothing at all. Reacting to the nonce rather than the pathname is
  // the point — the pathname has not changed.
  const navReclick = useAtomValue(navReclickAtom);
  const lastHandledReclick = useRef(0);
  useEffect(() => {
    if (!shouldHandleReclick(navReclick, basePath, lastHandledReclick.current)) return;
    lastHandledReclick.current = navReclick!.nonce;
    handleNavigateToLocalView();
  }, [navReclick, handleNavigateToLocalView, basePath]);

  // Open a folder this page was navigated to WITH — the handover from
  // Settings, where clicking a row used to land on the folder list and
  // leave the user to find the folder again.
  //
  // Runs once per request and clears the param: without the clear, going
  // back to the list and refreshing would drop the user into the folder
  // again, which fights the rule that Drive opens on the list. Explicitly
  // asking for a folder is the exception to that rule, not a contradiction
  // of it. Keyed on the request, not the mount (`shouldOpenFromUrl`): this
  // page stays mounted across "Show in folder" clicks.
  const openedFromUrlRef = useRef<string | null>(null);
  useEffect(() => {
    const decision = shouldOpenFromUrl(openedFromUrlRef.current, {
      label: urlOpenLabel,
      remote: Boolean(urlOpenRemote),
      subfolder: urlOpenSubfolder || null,
      file: urlOpenFile || null,
    });
    openedFromUrlRef.current = decision.key;
    if (!decision.open || !urlOpenLabel) return;
    // From the drive's root: a page rooted at a folder (Captures in a folder
    // of another drive) names its subfolders from that folder.
    const openPath = openSubfolderInDrive(pinned, urlOpenSubfolder);
    pendingSubfolderRef.current = openPath ? { path: openPath, missedOn: null } : null;
    // Pointed out once its folder is listed (`useDriveHighlight`). A folder
    // that never opens drops it after HIGHLIGHT_OPEN_LIMIT_MS, so it cannot
    // fire later when the user browses there on their own.
    setHighlightRequest(
      highlightRequestFromUrl({ label: urlOpenLabel, subfolder: urlOpenSubfolder, file: urlOpenFile }, Date.now(), pinned?.folder),
    );
    if (urlOpenRemote) {
      // A shared drive's browse label is not a name: show the one it came with.
      const openName = browseNameFromUrl(urlOpenLabel, urlOpenName);
      if (openName) {
        setSharedDriveNames((prev) =>
          prev.get(urlOpenLabel) === openName
            ? prev
            : new Map(prev).set(urlOpenLabel, openName),
        );
      }
      handleSelectRemoteFolderFromCards(urlOpenLabel);
    } else {
      handleSelectFolderFromCards(urlOpenLabel);
    }
    // The Drive page clears the request; a page with a `parent` keeps the
    // drive in the URL so a reload reopens it (`urlAfterOpen`). What it
    // replaces the URL with is remembered as handled, or the shorter
    // request would read as a new one and open the drive a second time.
    const next = urlAfterOpen(driveRoute, {
      label: urlOpenLabel,
      remote: Boolean(urlOpenRemote),
      name: urlOpenName,
      subfolder: urlOpenSubfolder,
      file: urlOpenFile,
    });
    if (next === null) return;
    if (parent) {
      openedFromUrlRef.current = shouldOpenFromUrl(null, {
        label: urlOpenLabel,
        remote: Boolean(urlOpenRemote),
        subfolder: null,
        file: null,
      }).key;
    }
    router.replace(next);
  }, [
    driveRoute,
    parent,
    pinned,
    urlOpenLabel,
    urlOpenRemote,
    urlOpenName,
    urlOpenSubfolder,
    urlOpenFile,
    handleSelectFolderFromCards,
    handleSelectRemoteFolderFromCards,
    router,
  ]);

  // Step into the requested folder the way a click on its row does, so the
  // URL is built by the same code and nothing about it is guessed here. A
  // deeper path ("Photos/2024") continues from that row's URL exactly as a
  // breadcrumb jump does. When the drive's root has loaded without the
  // first folder, it waits for one refresh of the listing before giving up
  // (`resolvePendingFolder`): a first capture creates its Captures folder.
  useEffect(() => {
    const wanted = pendingSubfolderRef.current;
    if (!wanted || isNested || isOnLocalView || isLoading) return;
    // A page rooted at a folder jumps straight there (below).
    if (pinnedOpenFolder(pinned, wanted.path)) return;
    const next = resolvePendingFolder(wanted, allData, getParam, basePath);
    pendingSubfolderRef.current = next.pending;
    if (next.url) router.push(next.url);
  }, [allData, isNested, isOnLocalView, isLoading, router, getParam, basePath, pinned]);

  // A page rooted at a folder inside a drive (captures kept in a folder of
  // another drive) lists that folder and what is under it, never the rest of
  // the drive. Every way above it (opening the page, the drive's root, a
  // crumb, a stale link) lands back on the folder, so this is the one place
  // that keeps the page inside it.
  const pinnedFolderUrl = useMemo(
    () => pinnedFolderHref(basePath, pinned, pinned ? drivePathsByLabel[pinned.label] : null),
    [basePath, pinned, drivePathsByLabel],
  );
  useEffect(() => {
    if (!pinnedFolderUrl || isRecentFiles || !pinned) return;
    // "Show in folder" into the pinned folder or a folder under it: go
    // there, built the way the root's own URL is, and point the file out
    // once it is listed. The page never shows the drive's root to step in
    // from, so the open is not left to the stepping above.
    const wanted = pinnedOpenFolder(pinned, pendingSubfolderRef.current?.path);
    if (wanted) {
      pendingSubfolderRef.current = null;
      const url = pinnedFolderHref(basePath, { ...pinned, folder: wanted }, drivePathsByLabel[pinned.label]);
      if (url) {
        router.replace(url);
        return;
      }
    }
    if (isInsidePinnedFolder(pinned, isNested, urlSubFolderPath)) return;
    router.replace(pinnedFolderUrl);
    // `highlightRequest`: a new "Show in folder" while the page is already
    // inside its folder changes nothing else this effect reads.
  }, [pinnedFolderUrl, isRecentFiles, pinned, isNested, urlSubFolderPath, router, basePath, drivePathsByLabel, highlightRequest]);

  // Build the breadcrumb path that lives in the drive header. Empty when
  // the user is on the Local cards view (DriveOnboarding); otherwise the
  // first segment is the active sync folder display name, followed by one
  // segment per nested directory the user has dived into.
  // Where the right-click menu's New Folder creates, for whichever view is
  // on screen. Resolved here because this is the component that knows
  // which drive is open and whether it is synced or only browsed — a
  // browsed drive has no directory to make, so it takes the other command.
  //
  // `undefined` on Recent Files: there is no folder open there, and the
  // menu falls back to the main drive's root.
  const newFolderTarget = useMemo<NewFolderTarget | undefined>(() => {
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

  // Load data on mount and set up interval refresh
  useEffect(() => {
    if (isRecentFiles) {
      return;
    }

    refreshUserFilesCallback();
  }, [refreshUserFilesCallback, isRecentFiles]);

  // Log error for debugging
  useEffect(() => {
    if (error) {
      console.error("Error in useUserFiles:", error);
    }
  }, [error]);

  // Header "Number of Files" — drive-level stat, NOT filter-aware.
  //   - Folder tab: Rust-aggregated per-label count (one entry per leaf
  //     file; empty folders contribute 0).
  //   - No active folder (mid-bootstrap): indexer count (deduplicated).
  // Search / filter activity intentionally does NOT change this number:
  // users asked for the header to stay anchored to the drive's totals
  // so they can see how a filtered result compares to the whole drive.
  const displayedFileCount = useMemo(() => {
    if (activeSyncFolderLabel) {
      return (
        regularFilesData?.labelStats?.[activeSyncFolderLabel]?.fileCount ?? 0
      );
    }

    if (remoteFileCount !== undefined) {
      return remoteFileCount;
    }

    if (isDriveStatsError) {
      return "—";
    }

    return 0;
  }, [
    activeSyncFolderLabel,
    remoteFileCount,
    regularFilesData?.labelStats,
    isDriveStatsError,
  ]);

  // Handle file drop events
  useEffect(() => {
    const handleFileDrop = (event: Event) => {
      const customEvent = event as CustomEvent;
      if (customEvent.detail?.files && addButtonRef.current) {
        console.log(
          "Handling files via global event",
          customEvent.detail.files,
        );
        addButtonRef.current.openWithFiles(customEvent.detail.files);
      }
    };

    window.addEventListener("hippius:file-drop", handleFileDrop);
    return () => {
      window.removeEventListener("hippius:file-drop", handleFileDrop);
    };
  }, []);

  // Load user's view mode preference on component mount
  useEffect(() => {
    async function loadViewModePreference() {
      const savedViewMode = await getViewModePreference();
      setViewMode(savedViewMode);
    }
    loadViewModePreference();
  }, []);

  // Update view mode and save preference
  const handleViewModeChange = useCallback((mode: "list" | "card") => {
    setViewMode(mode);
    saveViewModePreference(mode);
  }, []);

  // The Drive page always opens on the full folder list.
  //
  // This used to restore where the last session ended (active label,
  // local-view flag, remote label — three preferences kept mutually
  // exclusive by write discipline). Resuming there made the app hard to
  // navigate: there was no reliable way back to the list, and clicking
  // Drive in the sidebar returned to a folder rather than the top. There
  // is nothing to hydrate now, so this only releases the gate the
  // fallback effect below waits on.
  useEffect(() => {
    setActiveFolderHydrated(true);
  }, [isRecentFiles]);

  // Auto-fill / reconcile the active folder against the live label list.
  //   - On first hydration with no saved label: pick the first available.
  //   - When the active label is removed (e.g. via settings or another
  //     device): fall back to the first available, or null if none left
  //     (the parent then shows DriveOnboarding via isSyncPathConfigured).
  // The chosen fallback IS persisted so it stays stable across sessions.
  useEffect(() => {
    if (isRecentFiles) return;
    // A pinned page shows its own drive whatever the list says.
    if (pinned) return;
    if (!activeFolderHydrated) return;
    if (syncFolderLabels.length === 0) return;
    if (
      activeSyncFolderLabel &&
      syncFolderLabels.includes(activeSyncFolderLabel)
    ) {
      // List has caught up to the active label — any pending guard is done.
      if (pendingActiveLabelRef.current === activeSyncFolderLabel) {
        pendingActiveLabelRef.current = null;
      }
      return;
    }
    // The active label isn't in the list yet. If it's one the user just
    // selected/added this session, the list is merely stale from a
    // not-yet-landed `refetchUserFiles` — wait for it rather than bouncing
    // the user to the first folder. (A genuinely-removed label was never
    // marked pending, so it still falls back correctly.)
    if (
      activeSyncFolderLabel &&
      pendingActiveLabelRef.current === activeSyncFolderLabel
    ) {
      return;
    }
    const fallback = syncFolderLabels[0];
    setActiveSyncFolderLabel(fallback);
  }, [
    isRecentFiles,
    pinned,
    activeFolderHydrated,
    syncFolderLabels,
    activeSyncFolderLabel,
  ]);

  // Reload sync paths when settings are updated
  useEffect(() => {
    if (syncPathRefreshTrigger > 0) {
      let cancelled = false;

      // Reload private sync path
      (async () => {
        try {
          setIsLoadingPrivatePath(true);
          const result = await getPrivateSyncPath(polkadotAddress || undefined);
          if (!cancelled) {
            setSelectedPrivateFolderPath(result?.path ?? null);
            // Refetch file list so it reads from the new sync folder
            refetchUserFiles();
          }
        } catch (err) {
          console.error("Failed to reload private sync folder:", err);
        } finally {
          if (!cancelled) {
            setIsLoadingPrivatePath(false);
          }
        }
      })();

      return () => {
        cancelled = true;
      };
    }
  }, [syncPathRefreshTrigger, polkadotAddress, refetchUserFiles]);

  // Computed values for current view (always private)
  const currentSyncPath = selectedPrivateFolderPath;
  const isCurrentSyncPathEmpty = !currentSyncPath;
  const showCurrentStartSyncingSelector = showPrivateStartSyncingSelector;

  // Recent files specific logic - check if private path is available.
  // While path is still loading, treat as "has paths" to avoid flashing
  // the Start Syncing button before the async load completes.
  const hasNoSyncPaths = useMemo(() => {
    if (!isRecentFiles) return false;
    if (isLoadingPrivatePath) return false;
    return (
      selectedPrivateFolderPath === null ||
      selectedPrivateFolderPath === undefined
    );
  }, [isRecentFiles, selectedPrivateFolderPath, isLoadingPrivatePath]);

  // For recent files, check if sync path is available (not empty).
  // While loading, optimistically assume path exists to prevent button flash.
  const hasAnySyncPath = useMemo(() => {
    if (!isRecentFiles) return false;
    if (isLoadingPrivatePath) return true;
    const hasPrivate =
      selectedPrivateFolderPath !== null &&
      selectedPrivateFolderPath !== undefined &&
      selectedPrivateFolderPath !== "";
    return hasPrivate;
  }, [isRecentFiles, selectedPrivateFolderPath, isLoadingPrivatePath]);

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
    onUploaded: isRemoteView
      ? () => setNestedRefreshKey((k) => k + 1)
      : isNested
        ? refreshNestedListing
        : undefined,
  });

  // Determine what content to render
  let content;

  // Show loading while checking sync path or while loading sync paths.
  // Nested mode skips this check — by the time we have a `?subFolderPath`
  // URL, sync was already configured, and the nested listing hook owns
  // its own loading state surfaced through DriveContent.
  const shouldShowLoading =
    !isNested && (isCheckingSyncPath || isLoadingPrivatePath);

  if (shouldShowLoading) {
    content =
      viewMode === "card" ? (
        <CardViewSkeleton isRecentFiles={isRecentFiles} />
      ) : (
        <FilesTableSkeleton
          isRecentFiles={isRecentFiles}
          showUploadedBy={showAddedByFilter}
        />
      );
  } else if (error && !isRecentFiles && !isNested) {
    // `useUserFiles` exposes a terminal error (after TanStack Query's
    // retry budget is exhausted or the 15 s wall-clock cap in the
    // query fires). Without an explicit branch here the page stayed
    // blank with only the reauth banner at the top, which the user
    // reported as "loads indefinitely without displaying any content".
    content = (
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
          onClick={() => refetchUserFiles()}
        >
          Try again
        </button>
      </div>
    );
  } else if (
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
    content = (
      <DriveOnboarding
        onSyncStarted={handleOnboardingSyncStarted}
        onSelectFolder={handleSelectFolderFromCards}
        onOpenRemoteFolder={handleSelectRemoteFolderFromCards}
        isStorageFull={isStorageFull}
      />
    );
  } else if (
    showCurrentStartSyncingSelector &&
    !isRecentFiles &&
    !isNested &&
    !isRemoteRoot
  ) {
    // Show onboarding when Start Syncing is clicked. It still takes
    // `onSelectFolder`: the cards it renders are the same rows, and a row
    // that opens on one screen and does nothing on another is the bug this
    // pair of omissions caused.
    content = (
      <DriveOnboarding
        onSyncStarted={handleOnboardingSyncStarted}
        onSelectFolder={handleSelectFolderFromCards}
        onOpenRemoteFolder={handleSelectRemoteFolderFromCards}
        isStorageFull={isStorageFull}
      />
    );
  } else if (isOnLocalView && !isRecentFiles && !isNested && !isRemoteRoot) {
    // User clicked the "Local" breadcrumb segment. Reuses DriveOnboarding
    // for the cards view, but here we also pass `onSelectFolder` so a
    // card click switches the active folder instead of just opening the
    // action menu.
    // resumes on the same section the user last viewed.
    content = (
      <DriveOnboarding
        onSyncStarted={handleOnboardingSyncStarted}
        onSelectFolder={handleSelectFolderFromCards}
        onOpenRemoteFolder={handleSelectRemoteFolderFromCards}
        isStorageFull={isStorageFull}
      />
    );
  } else {
    // Compute whether sync path is effectively empty
    let effectiveSyncPathEmpty = false;

    if (isRecentFiles) {
      effectiveSyncPathEmpty = !hasAnySyncPath;
    } else if (isRemoteView) {
      // A remote drive has no local sync path by definition — the "set up
      // sync" empty state would be wrong here. An empty remote folder just
      // renders the plain no-entries state.
      effectiveSyncPathEmpty = false;
    } else {
      effectiveSyncPathEmpty = isCurrentSyncPathEmpty;
    }

    // Get file count for view all button
    const privateFileCount =
      regularFilesData?.files.filter((f) => f.type?.toLowerCase() === "private")
        .length || 0;

    content = (
      <FileSelectionProvider>
        {/* `pb-10` keeps a long, fully-scrolled drive list from sitting flush
            against the bottom of the page scroll. Applied on this outermost
            drive-content wrapper (a plain block in the page scroll) rather than
            inside the table — the table lives in `TableWrapper`, whose
            `overflow-y-auto` clips any padding added below it. Recent Files is
            excluded here: it renders on the Overview/home page, which owns the
            equivalent bottom gap on its `#recent-files` wrapper. */}
        <div className={cn("w-full relative", !isRecentFiles && "px-3 pb-10")}>
          {/* Sync connectivity alert. `SyncReauthRequiredAlert` is
              mounted globally in `ResponsiveContent` so it's visible
              on every authenticated route (not just /files). */}
          <SyncConnectivityAlert
            variant={isRecentFiles ? "compact" : "banner"}
          />

          {indexerAuthError && (
            <div
              role="alert"
              className="flex items-center gap-3 rounded-xl border border-red-200/70 bg-red-50 px-4 py-3 mb-4 dark:border-red-400/20 dark:bg-red-500/[0.08]"
            >
              <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-red-100 text-red-600 dark:bg-red-500/15 dark:text-red-400">
                <ShieldAlert className="size-[18px]" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-red-900 dark:text-red-200">
                  Couldn&apos;t load storage metrics
                </p>
                <p className="text-xs mt-0.5 text-red-700/90 dark:text-red-300/75">
                  {getSessionAuthErrorMessage(indexerAuthError)}
                </p>
              </div>
            </div>
          )}

          {(() => {
            // Drive content node — used both as a sibling (recent files) and
            // as children of DriveHeader (drive view, so it lives inside the
            // inner white card per Figma).
            const driveContent = (
              <DriveContent
                isRecentFiles={isRecentFiles}
                isLoading={isLoading}
                filteredData={statusFilteredData}
                // Paging owns what is on screen: the reveal-on-scroll
                // window is the thing it replaces, so a paged view must
                // not also be sliced by it.
                displayedData={browsePageRows ?? visibleData}
                searchTerm={searchTerm}
                searchTermTooShort={searchTermTooShort}
                activeFilters={activeFilters}
                viewMode={viewMode}
                error={error}
                hasMore={browsePagingActive ? false : effectiveHasMore}
                loadMore={browsePagingActive ? noopLoadMore : effectiveLoadMore}
                isLoadingMore={browsePagingActive ? false : remoteIsLoadingMore}
                isSyncPathEmpty={effectiveSyncPathEmpty}
                isStorageFull={isStorageFull}
                isRemoteView={isRemoteView}
                // The skeleton stands in for a PAGE, so it is the height of
                // one. The old fixed count was sized for a lazily revealed
                // window and left the table jumping when the rows landed.
                skeletonRows={browsePagingActive ? browsePageSize : undefined}
                sorting={browseSorting}
                onSortingChange={handleBrowseSortingChange}
                // Only a server-paged level arrives pre-ordered. A local
                // level is held whole here, so the table still sorts it
                // itself and gets a globally correct order for free.
                serverSorted={browsePagedOnServer}
                windowStart={browseWindowStart}
                // Only while a "Show in folder" is pending: reporting the
                // sorted level costs a pass over it on every sort.
                onSortedLevel={highlightRequest ? handleSortedLevel : undefined}
                newFolderTarget={newFolderTarget}
                onSyncPathConfigured={
                  isRecentFiles ? handleNavigateToSettings : handleStartSyncing
                }
                onUploadFile={
                  isRemoteView ? undefined : handleContextUploadFile
                }
                onAddFolder={isRemoteView ? undefined : handleContextAddFolder}
                onAddSyncFolder={
                  isRemoteView ? undefined : handleContextAddSyncFolder
                }
                drivePathsByLabel={drivePathsByLabel}
                currentSubfolderPath={
                  isNested ? (urlSubFolderPath ?? "") : null
                }
                showUploadedBy={showAddedByFilter}
                driveOwnerSs58={addedByOwnerSs58}
                driveOwnerName={addedByOwnerName}
              />
            );

            // The pager sits under the rows it pages, and only for the
            // browsed listing: Recent Files is a synthetic cross-drive merge
            // with no level to page, and a filter replaces the whole view
            // with a server-side search result that spans every folder.
            const browsePager =
              showBrowsePager ? (
                // `pt-4`: the pager is a control under the table, not the
                // table's last row. Without it the page numbers sat flush
                // against the final row's bottom rule and read as part of it.
                <div
                  className={cn(
                    "px-3 pb-3 pt-4 sm:px-5",
                    // Carries the row striping past the last row, so the block
                    // does not end on two bands of the same tone. Which band
                    // that is depends on how many rows the page rendered, so
                    // it cannot be a fixed class: see `pagerStripeClass`.
                    pagerStripeClass((browsePageRows ?? visibleData).length),
                  )}
                >
                  <Pagination
                    currentPage={browsePage}
                    totalPages={browseTotalPages}
                    setPage={setBrowsePage}
                    totalCount={browseTotalItems}
                    pageSize={browsePageSize}
                    setPageSize={handleBrowsePageSizeChange}
                    pageSizeOptions={BROWSE_PAGE_SIZE_OPTIONS}
                  />
                </div>
              ) : null;

            const refreshForCurrentView = isRecentFiles
              ? refreshRecentFilesCallback
              : isNested || isRemoteRoot
                ? refreshNestedListing
                : refreshUserFilesCallback;

            const driveHeader = (
              <DriveHeader
                isRecentFiles={isRecentFiles}
                isRefetching={false}
                isFetching={false}
                formattedStorageSize={formattedStorageSize}
                storageLabel={storageLabel}
                allFilteredDataLength={displayedFileCount}
                viewMode={viewMode}
                setViewMode={handleViewModeChange}
                searchTerm={searchTerm}
                handleSearchChange={handleSearchChange}
                activeFilters={activeFilters}
                handleRemoveFilter={handleRemoveFilter}
                refetchUserFiles={() => {
                  if (manualRefreshTimerRef.current) {
                    clearTimeout(manualRefreshTimerRef.current);
                  }
                  setIsManualRefreshing(true);
                  refreshForCurrentView();
                  manualRefreshTimerRef.current = setTimeout(
                    () => setIsManualRefreshing(false),
                    600,
                  );
                }}
                addButtonRef={addButtonRef}
                privateFileCount={privateFileCount}
                isSyncPathEmpty={effectiveSyncPathEmpty}
                // A browsed shared drive is no longer excluded: its wire
                // identity travels in the label, so uploads and New Folder
                // address the owner's namespace rather than this account's.
                // Whether the viewer MAY write is the role's business, and
                // that is `isReadOnlyDrive`.
                hideUploads={isRemoteView}
                remoteUpload={
                  // The label the remote listing itself reads, so the
                  // upload lands in the folder on screen rather than in
                  // whichever drive happened to be active before.
                  isRemoteView && remoteUploadLabel
                    ? {
                        label: remoteUploadLabel,
                        parentPath: isNested ? (urlSubFolderPath || undefined) : undefined,
                        onUploaded: () => setNestedRefreshKey((k) => k + 1),
                      }
                    : undefined
                }
                onStartSyncing={handleStartSyncing}
                hasNoSyncPaths={hasNoSyncPaths}
                isStorageFull={isStorageFull}
                onNavigateToSettings={handleNavigateToSettings}
                selectedFileExtension={filterState.fileExtension}
                selectedDateRange={filterState.dateRange}
                selectedFileSizes={filterState.fileSizes}
                excludedOnly={filterState.excludedOnly}
                onFileExtensionChange={handleFileExtensionChange}
                onDateRangeChange={handleDateRangeChange}
                onFileSizesChange={handleFileSizesChange}
                onExcludedOnlyChange={handleExcludedOnlyChange}
                showExcludedFilter={showExcludedFilter}
                addedByOptions={showAddedByFilter ? addedByOptions : undefined}
                selectedUploadedBy={filterState.uploadedBy}
                onUploadedByChange={
                  showAddedByFilter ? handleUploadedByChange : undefined
                }
                defaultFolderLabel={activeSyncFolderLabel}
                isFolderUploadOpen={isFolderUploadOpen}
                onSetFolderUploadOpen={handleFolderUploadOpenChange}
                folderUploadInitialPath={folderUploadInitialPath}
                breadcrumbSegments={breadcrumbSegments}
                onBreadcrumbLocalClick={handleNavigateToLocalView}
                // A pinned page has no folder list for the root crumb to open.
                hideBreadcrumbRoot={Boolean(pinned)}
                breadcrumbRootLabel={parent?.label}
                openDriveLabel={openDriveLabel}
                browsedSharedDrive={browsedSharedDrive}
                isReadOnlyDrive={!openDriveCanWrite}
                openDriveDisplayName={openDriveName}
                isNested={isNested}
                nestedFolderName={isNested ? urlFolderName : null}
                nestedSubfolderPath={isNested ? urlSubFolderPath : null}
                nestedSyncBasePath={
                  isNested ? (nestedDrive?.syncPath ?? null) : null
                }
                nestedMainFolderActualName={
                  isNested ? urlMainFolderActualName : null
                }
                onNestedUploadSuccess={
                  isNested && !isRemoteView ? refreshNestedListing : undefined
                }
                onDownloadFolder={
                  // Local nested only: the zip export packs from the local
                  // sync root, which a remote drive doesn't have.
                  isNested && !isRemoteView
                    ? handleDownloadNestedFolder
                    : undefined
                }
                isDownloadingFolder={isDownloadingFolder}
              >
                {!isRecentFiles && (
                  <>
                    <div className="empty:hidden px-3 pt-3 sm:px-4">
                      <UploadingHereStrip
                        label={
                          remoteUploadLabel ??
                          (isOnLocalView ? null : activeSyncFolderLabel)
                        }
                        subPath={isNested ? (urlSubFolderPath ?? "") : ""}
                      />
                    </div>
                    {driveContent}
                    {browsePager}
                  </>
                )}
              </DriveHeader>
            );

            if (isRecentFiles) {
              // Recent Files card — the OUTER wrapper owns the full card
              // chrome (border + radius + clip), mirroring the drive page's
              // outer grey card. Previously the wrapper painted only bg +
              // shadow with square corners while the header inside rounded
              // its own corners: the wrapper's light corners peeked out
              // behind the header, and the header's bottom radius dangled
              // over the card grid. DriveContent sits as a sibling of
              // DriveHeader inside this one closed card.
              return (
                <div
                  className={cn(
                    "overflow-hidden rounded-[8px]",
                    "bg-grey-light-300 border border-grey-dark-100",
                    "shadow-[0px_1px_1.1px_0px_rgba(0,0,0,0.04)]",
                    "dark:bg-black-primary-bg dark:border-black-300",
                    "dark:shadow-[0px_1px_1.1px_0px_rgba(0,0,0,0.4)]",
                  )}
                >
                  {driveHeader}
                  {driveContent}
                </div>
              );
            }

            // Drive view — DriveHeader owns the nested card structure and
            // hosts DriveContent as its children. The move provider wraps
            // both, so a breadcrumb crumb takes a drop like a folder row.
            return <DriveMoveProvider target={moveTarget}>{driveHeader}</DriveMoveProvider>;
          })()}
          <SelectionBarRoom />
        </div>
      </FileSelectionProvider>
    );
  }

  return (
    <>
      {content}

      <HcfsSetupDialog
        open={showHcfsSetup}
        onClose={() => setShowHcfsSetup(false)}
        onComplete={handleHcfsSetupComplete}
        loading={isInitializing}
      />

      <MnemonicBackupDialog
        open={showMnemonicBackup}
        mnemonic={mnemonicToBackup || ""}
        onConfirm={handleMnemonicBackupConfirm}
        onClose={handleMnemonicBackupConfirm}
      />

      {/* The same picker the Drive page opens from its own Sync a Folder
          button. Mounted here so Recent Files can offer it without
          navigating to Settings; renders nothing while closed. */}
      <AddLocalFolderDialog
        open={showSyncFolderDialog}
        onClose={() => setShowSyncFolderDialog(false)}
        onSuccess={() => {
          setShowSyncFolderDialog(false);
          refetchUserFiles();
        }}
      />
    </>
  );
};

export default DriveContainer;
