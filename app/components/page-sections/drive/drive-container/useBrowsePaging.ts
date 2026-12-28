"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { useAtom } from "jotai";
import { usePathname } from "next/navigation";
import type { SortingState } from "@tanstack/react-table";

import { useSessionSort } from "@/app/lib/drive/sessionSort";

import { browsePageSizeAtom } from "@/app/lib/global-atoms/drivePagingAtoms";

import type { DriveRouteState } from "./useDriveRouteState";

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

/** The page, page size and order of the browsed level. */
export function useBrowsePaging(route: DriveRouteState) {
  const { remoteUploadLabel, isNested, urlSubFolderPath } = route;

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
  //
  // Remembered per page for the session (`sessionSort`), so coming back to
  // My Drive from the Overview keeps the order picked there.
  const [browseSorting, setBrowseSorting] = useSessionSort(`drive:${usePathname() ?? ""}`);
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
  }, [setBrowseSorting]);

  // Page 1 whenever the level changes. Landing on page 4 of a folder the user
  // just opened shows them a window they did not ask for, and for a folder
  // with fewer pages than that it shows them nothing at all.
  const browseLevelKey = `${remoteUploadLabel ?? ""}::${isNested ? urlSubFolderPath || "" : ""}`;
  const lastBrowseLevelRef = useRef(browseLevelKey);
  if (lastBrowseLevelRef.current !== browseLevelKey) {
    lastBrowseLevelRef.current = browseLevelKey;
    if (browsePage !== 1) setBrowsePage(1);
  }

  // Changing the size changes which rows page 1 holds, so the reader is put
  // back on it rather than left on a page number that now means something
  // else (or no longer exists).
  const handleBrowsePageSizeChange = useCallback((size: number) => {
    setBrowsePageSize(size);
    setBrowsePage(1);
  }, [setBrowsePageSize]);

  return {
    browsePage,
    setBrowsePage,
    browsePageSize,
    browseSorting,
    browseSort,
    handleBrowseSortingChange,
    handleBrowsePageSizeChange,
    browseLevelKey,
  };
}

export type BrowsePaging = ReturnType<typeof useBrowsePaging>;
