"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useAtomValue, useSetAtom } from "jotai";

import { useUrlParams } from "@/app/utils/hooks/useUrlParams";
import { remoteLabelFromSource } from "@/app/lib/hooks/use-nested-folder-listing";
import { driveAtFolderListAtom } from "@/app/lib/global-atoms/driveViewAtoms";
import { driveStatusesAtom } from "@/app/lib/global-atoms/unpinAtoms";
import {
  browseNameFromUrl,
  parseSharedDriveLabel,
} from "@/app/lib/shared-drives/sharedDriveLabel";
import { isDriveFolderListView, isNestedFolderView } from "@/lib/utils/filesViewMode";

import { useDriveRoute } from "../driveRoute";
import { initialDriveView, isPathInside } from "../driveTrail";
import type { HighlightRequest } from "../highlightEntry";
import type { PendingFolder } from "../openFolderPath";

/**
 * Which drive and folder is on screen: the session state (active drive, the
 * folder list) plus the nested folder the URL names, and what follows from
 * them. Moving between them is `useDriveNavigation`.
 */
export function useDriveRouteState() {
  // Active sync folder for the breadcrumb-based drive view. Replaces the
  // legacy "All / per-folder tabs" flow with a single-folder-at-a-time
  // model where the user navigates back to a "Local" cards view via the
  // breadcrumb (see SyncFolderBreadcrumb / DriveOnboarding).
  //
  // - `activeSyncFolderLabel`: which folder is open, for the session
  //   only. `null` means we
  //   haven't picked a folder yet (first launch or saved label removed);
  //   the bootstrap effect in `useDriveNavigation` resolves it to the first
  //   available label.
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
  // Set false by opening a drive here; `isOnLocalView` below is the answer.
  const [noDriveOpened, setIsOnLocalView] = useState(initialView.onFolderList);

  // A label the user JUST selected or added this session that may not yet
  // appear in `syncFolderLabels` (that list lags behind a `refetchUserFiles`).
  // The reconcile effect (`useDriveNavigation`) must not treat such a label as "removed" and
  // bounce the user back to the first folder — the bug where syncing a 2nd
  // folder dropped the user onto the 1st. Cleared once the list catches up.
  // A pinned drive just set up is in the same position until the list has it.
  const pendingActiveLabelRef = useRef<string | null>(initialView.syncLabel);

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
    isNestedFolderView({
      folderName: urlFolderName,
      subFolderPath: urlSubFolderPath,
    });

  // A folder in the URL is never the folder list, also when the page opened on
  // it (a reload, Back from Settings): its trail, its filters and New all need
  // the drive it is in.
  const isOnLocalView = noDriveOpened && !isNested;

  // Tell the page which view is on screen, because it cannot work this out
  // for itself: opening a synced drive from the folder list is a state
  // change here, not a navigation, so the URL still reads `/files` inside a
  // drive.
  const setAtFolderList = useSetAtom(driveAtFolderListAtom);
  const atFolderList = isDriveFolderListView({
    isOnLocalView,
    isNested,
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
        if (entry.path && isPathInside(urlFolderSource, entry.path)) {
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
    !isNested && !isOnLocalView && Boolean(activeRemoteLabel);
  const isRemoteView = isRemoteRoot || Boolean(nestedDrive?.remote);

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
    !isNested && !isOnLocalView && Boolean(activeSyncFolderLabel);

  const remoteUploadLabel = nestedDrive?.label ?? (isRemoteRoot ? activeRemoteLabel : null);

  // Derived from the label, never held beside it: a navigation that cleared
  // one and not the other would browse the next drive under somebody else's
  // namespace. See `sharedDriveLabel.ts`.
  const browsedSharedDrive = parseSharedDriveLabel(remoteUploadLabel);

  return {
    driveRoute,
    basePath,
    pinned,
    parent,
    activeSyncFolderLabel,
    setActiveSyncFolderLabel,
    activeRemoteLabel,
    setActiveRemoteLabel,
    isOnLocalView,
    setIsOnLocalView,
    pendingActiveLabelRef,
    pendingSubfolderRef,
    highlightRequest,
    setHighlightRequest,
    sharedDriveNames,
    setSharedDriveNames,
    labelDisplayNames,
    drivePathsByLabel,
    getParam,
    urlFolderName,
    urlMainFolderActualName,
    urlSubFolderPath,
    urlFolderSource,
    urlMainReqHash,
    urlOpenLabel,
    urlOpenRemote,
    urlOpenName,
    urlOpenSubfolder,
    urlOpenFile,
    isNested,
    nestedDrive,
    isRemoteRoot,
    isRemoteView,
    isLocalDriveOpen,
    remoteUploadLabel,
    browsedSharedDrive,
  };
}

export type DriveRouteState = ReturnType<typeof useDriveRouteState>;
