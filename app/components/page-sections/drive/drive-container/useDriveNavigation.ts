"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useAtomValue } from "jotai";

import { navReclickAtom } from "@/app/components/sidebar/sideBarAtoms";
import { shouldHandleReclick } from "@/app/components/sidebar/navReclick";
import { browseNameFromUrl } from "@/app/lib/shared-drives/sharedDriveLabel";

import {
  driveRootHref,
  isInsidePinnedFolder,
  openSubfolderInDrive,
  pinnedFolderHref,
  pinnedOpenFolder,
  urlAfterOpen,
} from "../driveTrail";
import { highlightRequestFromUrl } from "../highlightEntry";
import { resolvePendingFolder, rowsOfDrive, shouldOpenFromUrl } from "../openFolderPath";
import type { DriveListing } from "./useDriveListing";
import type { DriveRouteState } from "./useDriveRouteState";
import type { DriveSetup } from "./useDriveSetup";

/**
 * Moving between the folder list, a drive and its folders: the handlers the
 * cards and breadcrumb call, and the effects that open what a link asked for.
 */
export function useDriveNavigation({
  syncFolderLabels,
  route,
  listing,
  setup,
}: {
  syncFolderLabels: string[];
  route: DriveRouteState;
  listing: DriveListing;
  setup: DriveSetup;
}) {
  const router = useRouter();
  const {
    driveRoute,
    basePath,
    pinned,
    parent,
    activeSyncFolderLabel,
    setActiveSyncFolderLabel,
    setActiveRemoteLabel,
    isOnLocalView,
    setIsOnLocalView,
    pendingActiveLabelRef,
    pendingSubfolderRef,
    highlightRequest,
    setHighlightRequest,
    setSharedDriveNames,
    drivePathsByLabel,
    getParam,
    urlSubFolderPath,
    urlFolderSource,
    urlMainReqHash,
    urlOpenLabel,
    urlOpenRemote,
    urlOpenName,
    urlOpenSubfolder,
    urlOpenFile,
    isNested,
    isRemoteRoot,
  } = route;
  const { allData, isLoading } = listing;
  const { setShowPrivateStartSyncingSelector } = setup;

  // Tracks whether the saved label has been hydrated, so the bootstrap
  // / fallback effects don't fight each other on first mount.
  const [activeFolderHydrated, setActiveFolderHydrated] = useState(false);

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
  }, [
    isNested,
    router,
    pinned,
    parent,
    basePath,
    setActiveRemoteLabel,
    setActiveSyncFolderLabel,
    setIsOnLocalView,
  ]);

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
    [
      router,
      driveRoute,
      pendingActiveLabelRef,
      setActiveRemoteLabel,
      setActiveSyncFolderLabel,
      setIsOnLocalView,
    ],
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
  }, [
    pendingActiveLabelRef,
    setActiveSyncFolderLabel,
    setActiveRemoteLabel,
    setIsOnLocalView,
    setShowPrivateStartSyncingSelector,
  ]);

  // Open a REMOTE (server-only) drive from its card row — the browsable
  // counterpart of `handleSelectFolderFromCards`.
  const handleSelectRemoteFolderFromCards = useCallback((label: string) => {
    setActiveRemoteLabel(label);
    setIsOnLocalView(false);
  }, [setActiveRemoteLabel, setIsOnLocalView]);

  // Clicking "Drive" in the sidebar returns to the folder list from
  // wherever the user is — a folder, a nested subfolder, a remote drive.
  //
  // The Link points at the route this page already occupies, so Next does
  // not remount it and the view state survives; without this the click
  // did nothing at all. Reacting to the nonce rather than the pathname is
  // the point — the pathname has not changed.
  const navReclick = useAtomValue(navReclickAtom);
  // Clicks from before this page opened are not for it: a drive opened from
  // Shared would otherwise close again at once.
  const lastHandledReclick = useRef(navReclick?.nonce ?? 0);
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
    pendingSubfolderRef,
    setHighlightRequest,
    setSharedDriveNames,
  ]);

  // The open drive's own rows. Memoized: `resolvePendingFolder` tells one
  // listing from the next by identity.
  const openDriveRows = useMemo(
    () => rowsOfDrive(allData, isRemoteRoot ? null : activeSyncFolderLabel),
    [allData, isRemoteRoot, activeSyncFolderLabel],
  );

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
    const next = resolvePendingFolder(wanted, openDriveRows, getParam, basePath);
    pendingSubfolderRef.current = next.pending;
    if (next.url) router.push(next.url);
  }, [openDriveRows, isNested, isOnLocalView, isLoading, router, getParam, basePath, pinned, pendingSubfolderRef]);

  // A page rooted at a folder inside a drive (captures kept in a folder of
  // another drive) lists that folder and what is under it, never the rest of
  // the drive. Every way above it (opening the page, the drive's root, a
  // crumb, a stale link) lands back on the folder, so this is the one place
  // that keeps the page inside it.
  const pinnedFolderUrl = useMemo(
    () => pinnedFolderHref(basePath, pinned, pinned ? drivePathsByLabel[pinned.label] : null),
    [basePath, pinned, drivePathsByLabel],
  );
  // The folder a "Show in folder" is on its way to, until a folder of the
  // page is on screen. The URL lands a render or more after the jump, and
  // this effect runs again before then (the request itself is state): with
  // nothing to remember the jump by, that run sent the page back to its root
  // and the capture was never shown.
  const headingToRef = useRef<string | null>(null);
  useEffect(() => {
    if (!pinnedFolderUrl || !pinned) return;
    // "Show in folder" into the pinned folder or a folder under it: go
    // there, built the way the root's own URL is, and point the file out
    // once it is listed. The page never shows the drive's root to step in
    // from, so the open is not left to the stepping above.
    const wanted = pinnedOpenFolder(pinned, pendingSubfolderRef.current?.path);
    if (wanted) {
      pendingSubfolderRef.current = null;
      const url = pinnedFolderHref(basePath, { ...pinned, folder: wanted }, drivePathsByLabel[pinned.label]);
      if (url) {
        headingToRef.current = url;
        router.replace(url);
        return;
      }
    }
    if (isInsidePinnedFolder(pinned, isNested, urlSubFolderPath)) {
      headingToRef.current = null;
      return;
    }
    router.replace(headingToRef.current ?? pinnedFolderUrl);
    // `highlightRequest`: a new "Show in folder" while the page is already
    // inside its folder changes nothing else this effect reads.
  }, [pinnedFolderUrl, pinned, isNested, urlSubFolderPath, router, basePath, drivePathsByLabel, highlightRequest, pendingSubfolderRef]);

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
  }, []);

  // Auto-fill / reconcile the active folder against the live label list.
  //   - On first hydration with no saved label: pick the first available.
  //   - When the active label is removed (e.g. via settings or another
  //     device): fall back to the first available, or null if none left
  //     (the parent then shows DriveOnboarding via isSyncPathConfigured).
  // The chosen fallback IS persisted so it stays stable across sessions.
  useEffect(() => {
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
    pinned,
    activeFolderHydrated,
    syncFolderLabels,
    activeSyncFolderLabel,
    pendingActiveLabelRef,
    setActiveSyncFolderLabel,
  ]);

  return {
    handleNavigateToLocalView,
    handleNavigateToSyncFolderRoot,
    handleNavigateToBreadcrumbSegment,
    handleSelectFolderFromCards,
    handleSelectRemoteFolderFromCards,
  };
}

export type DriveNavigation = ReturnType<typeof useDriveNavigation>;
