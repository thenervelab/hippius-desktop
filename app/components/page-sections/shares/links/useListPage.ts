// Paging shared by the two Shared Links lists.

import React from "react";
import { type OnChangeFn, type SortingState } from "@tanstack/react-table";

import {
  DRIVE_LIST_PAGE_SIZE,
  resolveFolderListPage,
} from "@/components/page-sections/drive/folder-list/folderListPaging";

/**
 * Rows per page on both lists, the page size of Shared Drives and the Drive
 * page's drive list. With this many or fewer there is no pager.
 */
export const SHARES_PAGE_SIZE = DRIVE_LIST_PAGE_SIZE;

/**
 * One list's page: paged in the client (the listings arrive whole) over the
 * sorted rows, clamped so a revoke or remove that empties the last page steps
 * back to the one before, and back to page 1 whenever the sort changes.
 */
export function useListPage(total: number) {
  const [page, setPage] = React.useState(1);
  const view = resolveFolderListPage({ total, page, pageSize: SHARES_PAGE_SIZE });
  // The view is already clamped; this keeps the state with it, so a row
  // coming back later does not jump the list to a page nobody asked for.
  const shownPage = view.page;
  React.useEffect(() => {
    if (shownPage !== page) setPage(shownPage);
  }, [shownPage, page]);
  return { view, setPage };
}

/** A sort change that also takes the list back to its first page. */
export function sortingResetsPage(
  setSorting: React.Dispatch<React.SetStateAction<SortingState>>,
  setPage: (page: number) => void,
): OnChangeFn<SortingState> {
  return (updater) => {
    setSorting(updater);
    setPage(1);
  };
}
