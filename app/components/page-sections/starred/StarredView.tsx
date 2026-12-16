"use client";

// The Starred page: every file, folder and drive this account starred, in
// every drive it can read (its own, drives shared with it, granted folders).
//
// The list is the Drive's own view (`DriveContent`: the files table and the
// card grid), so a starred row looks, expands, collapses, previews and acts
// exactly as it does in the Drive, in list and card view. A starred drive is
// a row for the whole drive (`isDriveRoot`), which expands to its root.
//
// A folder or drive opens right here, as a drive opens on Shared Drives: the
// URL names it (`?openLabel=…`, `DriveRoute.folderHref`), and the page then
// hosts the Drive's container for that drive with "Starred" as the trail's
// first crumb, so Back from the drive's root comes back to the list.
//
// Rust lists the stars and resolves every drive (`list_starred`). The list
// is searched by name here and sorted by the table, until the server can
// search it (hcfs#1452).
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useAtomValue, useSetAtom } from "jotai";
import { Star } from "lucide-react";

import { Button } from "@/components/ui/button";
import { RefreshButton, SearchInput } from "@/components/ui";
import DriveContainer from "@/components/page-sections/drive/DriveContainer";
import DriveContent from "@/components/page-sections/drive/DriveContent";
import { isDriveOpenInUrl } from "@/components/page-sections/drive/driveTrail";
import ViewModeToggle, { type ViewMode } from "@/components/page-sections/drive/ViewModeToggle";
import { DriveRouteContext, type DriveRoute } from "@/components/page-sections/drive/driveRoute";
import { FileSelectionProvider } from "@/app/contexts/FileSelectionContext";
import FilesPanel from "@/components/page-sections/drive/FilesPanel";
import { SelectionToolbarProvider } from "@/components/page-sections/drive/SelectionToolbarSlot";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { useStarredListing, useStars } from "@/app/lib/starred/useStars";
import { driveStatusesAtom } from "@/app/lib/global-atoms/unpinAtoms";
import { fileDetailsPanelAtom } from "@/app/lib/global-atoms/fileDetailsAtoms";
import { useUrlParams } from "@/app/utils/hooks/useUrlParams";
import { STARRED_ROUTE } from "@/app/lib/routes";
import { getViewModePreference, saveViewModePreference } from "@/app/lib/utils/userPreferencesDb";

import { arrangeStarredItems, starredFolderHref, starredItemRow, starredOpenNames } from "./starredRows";

export const STARRED_TITLE = "Starred";
export const STARRED_EMPTY_TITLE = "No starred items yet";
export const STARRED_EMPTY_NOTE = "Star files, folders and drives to find them here.";
export const STARRED_ERROR = "Couldn't load Starred.";
export const STARRED_UNAVAILABLE = "Starred isn't available yet";

const noopLoadMore = () => {};

/** A drive opened from the list, on this page: the trail starts at "Starred" and leads back here. */
const STARRED_DRIVE_ROUTE: DriveRoute = {
  basePath: STARRED_ROUTE,
  pinned: null,
  parent: { label: STARRED_TITLE, href: STARRED_ROUTE },
};

export default function StarredView() {
  const { getParam } = useUrlParams();
  return isDriveOpenInUrl(getParam) ? <StarredDriveView /> : <StarredList />;
}

/** A starred folder or drive, opened right here in the Drive's own container. */
function StarredDriveView() {
  // A file's details belong to the drive they were opened in.
  const setFileDetails = useSetAtom(fileDetailsPanelAtom);
  useEffect(() => () => setFileDetails(null), [setFileDetails]);
  return (
    <DriveRouteContext.Provider value={STARRED_DRIVE_ROUTE}>
      <DriveContainer />
    </DriveRouteContext.Provider>
  );
}

/** Everything starred, in the Drive's own list and card views. */
function StarredList() {
  const { isItemStarred } = useStars();
  const listing = useStarredListing();
  const driveStatuses = useAtomValue(driveStatusesAtom);

  const [query, setQuery] = useState("");
  const [viewMode, setViewMode] = useState<ViewMode>("list");

  // The Drive's list-or-cards choice, so both pages open the same way.
  useEffect(() => {
    let cancelled = false;
    void getViewModePreference().then((mode) => {
      if (!cancelled) setViewMode(mode);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  const changeViewMode = useCallback((mode: ViewMode) => {
    setViewMode(mode);
    void saveViewModePreference(mode);
  }, []);

  // An item unstarred here leaves the list at once; the next listing agrees.
  const starred = useMemo(
    () => (listing.data?.items ?? []).filter((item) => isItemStarred(item)),
    [listing.data, isItemStarred],
  );
  // Drives, then folders, then files, by name: the cards' order, and the
  // table's until a column header sorts it.
  const rows: FormattedUserFile[] = useMemo(
    () =>
      arrangeStarredItems(starred, query).map((item) =>
        starredItemRow(item, item.openRemote ? null : (driveStatuses.get(item.openLabel)?.path ?? null)),
      ),
    [starred, query, driveStatuses],
  );

  // Where each synced drive is on disk, so a row in one expands from there.
  const drivePathsByLabel = useMemo(() => {
    const paths: Record<string, string> = {};
    for (const [label, status] of driveStatuses) {
      if (status?.path) paths[label] = status.path;
    }
    return paths;
  }, [driveStatuses]);

  const openNames = useMemo(() => starredOpenNames(starred), [starred]);
  const route = useMemo<DriveRoute>(
    () => ({
      basePath: STARRED_ROUTE,
      pinned: null,
      folderHref: (folder, parentPath) => starredFolderHref(folder, parentPath, openNames),
    }),
    [openNames],
  );

  const listingData = listing.data;
  const loading = listing.isLoading;

  // Nothing to search or lay out with nothing starred, or a list not read.
  const hasList = loading || starred.length > 0;

  let body: React.ReactNode;
  if (listing.isError) {
    body = (
      <StarredState
        title={STARRED_ERROR}
        action={
          <Button variant="raised" size="sm" className="h-8 px-3 text-sm" onClick={() => void listing.refetch()}>
            Try again
          </Button>
        }
      />
    );
  } else if (listingData && !listingData.available) {
    body = <StarredState title={STARRED_UNAVAILABLE} />;
  } else if (!loading && starred.length === 0) {
    body = <StarredState icon title={STARRED_EMPTY_TITLE} note={STARRED_EMPTY_NOTE} />;
  } else {
    body = (
      <DriveContent
        isLoading={loading}
        filteredData={rows}
        displayedData={rows}
        searchTerm={query}
        activeFilters={[]}
        viewMode={viewMode}
        hasMore={false}
        loadMore={noopLoadMore}
        drivePathsByLabel={drivePathsByLabel}
      />
    );
  }

  // Nothing to refresh, search or switch with an empty list: no toolbar
  // band, only the message in the panel.
  if (!hasList) {
    return (
      <div className="flex min-w-0 flex-col">
        <div className="relative w-full px-3 pb-10">
          <section className="flex w-full flex-col overflow-hidden rounded-lg border border-drive-border bg-drive-surface">
            <h2 className="sr-only">{STARRED_TITLE}</h2>
            {body}
          </section>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col">
      <DriveRouteContext.Provider value={route}>
        <FileSelectionProvider>
          <div className="relative w-full px-3 pb-10">
            <SelectionToolbarProvider>
              <FilesPanel
                title={STARRED_TITLE}
                lead={
                  hasList ? (
                    <SearchInput
                      value={query}
                      onChange={setQuery}
                      placeholder="Search Starred"
                      className="-ml-2.5 w-[240px]"
                    />
                  ) : null
                }
                controls={
                  <>
                    <RefreshButton
                      ariaLabel="Refresh"
                      refetching={listing.isFetching}
                      ariaLabel="Refresh"
                      className="size-8 border-drive-chip-border bg-drive-raised hover:bg-drive-row-active dark:border-drive-chip-border dark:bg-drive-raised dark:hover:bg-drive-row-active"
                      iconClassName="size-4"
                      onClick={() => void listing.refetch()}
                    />
                    {hasList && <ViewModeToggle viewMode={viewMode} setViewMode={changeViewMode} />}
                  </>
                }
              >
                {body}
              </FilesPanel>
            </SelectionToolbarProvider>
          </div>
        </FileSelectionProvider>
      </DriveRouteContext.Provider>
    </div>
  );
}

/** Nothing starred, an older server, or a list that could not be read. */
function StarredState({
  title,
  note,
  icon = false,
  action,
}: {
  title: string;
  note?: string;
  icon?: boolean;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-4 py-16 text-center">
      {icon && (
        <span className="flex size-10 items-center justify-center rounded-full bg-drive-accent/10 text-drive-accent-link">
          <Star className="size-5" strokeWidth={1.75} aria-hidden="true" />
        </span>
      )}
      <p className="text-body-02 text-drive-text">{title}</p>
      {note && <p className="-mt-2 text-body-03 text-drive-text-subtle">{note}</p>}
      {action}
    </div>
  );
}
