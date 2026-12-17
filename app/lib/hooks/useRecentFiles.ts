import { useCallback, useEffect, useMemo } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import type { SortingState } from "@tanstack/react-table";

import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import type { DateRange } from "@/app/lib/types/dateRange";
import type { FileExtension } from "@/app/lib/utils/fileTypeMapper";
import { useWalletAuth } from "@/lib/wallet-auth-context";

/** Every in-app delete, rename and move reads this again (`notifyFilesMutated`). */
export const RECENT_FILES_QUERY_KEY = "recent-files";

export const RECENT_FILES_PAGE_SIZE = 50;

/**
 * How many pages one read may walk when the sizes picked leave a hole the
 * server's one size range cannot say (Small and Very Large), and a whole page
 * falls in the hole.
 */
const MAX_PAGES_PER_READ = 5;

/** How long after a file finishes syncing the list is read again. */
const SYNC_REFRESH_MS = 4_000;

export interface RecentFilesFilters {
  fileExtension?: FileExtension;
  dateRange?: DateRange;
  fileSizes?: number[];
}

/** What `search_files` takes, as far as this list uses it. */
export interface RecentFilesParams {
  fileExtension?: string;
  sizeMin?: number;
  sizeMax?: number;
  dateFrom?: number;
  dateTo?: number;
  sortBy: "name" | "size" | "date";
  sortOrder: "asc" | "desc";
}

/**
 * The bytes each size choice covers, as `filter_file_entries` reads them in
 * Rust. Any other number is a custom "at least this".
 */
const SIZE_RANGES: Record<number, [min: number, max: number | undefined]> = {
  1: [0, 999_999],
  1_000_000: [1_000_000, 100_000_000],
  100_000_000: [100_000_001, 1_000_000_000],
  1_000_000_000: [1_000_000_001, undefined],
};

/** Midnight of a YYYY-MM-DD day on this computer, `days` later, in seconds. */
function localDayStart(ymd: string, days = 0): number | undefined {
  const [y, m, d] = ymd.split("-").map(Number);
  if (!y || !m || !d) return undefined;
  return Math.floor(new Date(y, m - 1, d + days).getTime() / 1000);
}

/** The server's one size range around the sizes picked, and the days as seconds. */
export function recentFilesParams(filters: RecentFilesFilters, sorting: SortingState = []): RecentFilesParams {
  const { fileExtension, dateRange, fileSizes = [] } = filters;
  const ranges = fileSizes.map((size) => SIZE_RANGES[size] ?? [size, undefined]);
  const sizeMin = ranges.length > 0 ? Math.min(...ranges.map(([min]) => min)) : 0;
  const open = ranges.some(([, max]) => max === undefined);
  const sizeMax = ranges.length > 0 && !open ? Math.max(...ranges.map(([, max]) => max ?? 0)) : undefined;
  const dayAfter = dateRange?.to ? localDayStart(dateRange.to, 1) : undefined;

  const sort = sorting[0];
  const sortBy = sort?.id === "name" ? "name" : sort?.id === "size" ? "size" : "date";

  return {
    fileExtension,
    sizeMin: sizeMin > 0 ? sizeMin : undefined,
    sizeMax,
    dateFrom: dateRange?.from ? localDayStart(dateRange.from) : undefined,
    dateTo: dayAfter === undefined ? undefined : dayAfter - 1,
    sortBy,
    sortOrder: sort && !sort.desc ? "asc" : "desc",
  };
}

interface RecentFilesPage {
  files: FormattedUserFile[];
  /** Where the next page starts, or null after the last one. */
  next: number | null;
}

async function readPage(
  accountId: string,
  params: RecentFilesParams,
  fileSizes: number[],
  offset: number,
): Promise<RecentFilesPage> {
  let at = offset;
  for (let page = 0; page < MAX_PAGES_PER_READ; page += 1) {
    const found = await invoke<FormattedUserFile[]>("search_files", {
      accountId,
      params: { ...params, offset: at, limit: RECENT_FILES_PAGE_SIZE },
    });
    at += RECENT_FILES_PAGE_SIZE;
    // The end is an empty page, not a short one: Rust leaves out rows that
    // have neither a name nor a path.
    if (found.length === 0) return { files: [], next: null };
    // Several sizes are one range to the server; Rust takes out the hole.
    const files =
      fileSizes.length > 1
        ? await invoke<FormattedUserFile[]>("filter_file_entries", { files: found, filters: { fileSizes } })
        : found;
    if (files.length > 0) return { files, next: at };
  }
  return { files: [], next: at };
}

/**
 * The account's files from every drive and every device, newest first unless a
 * column says otherwise, read a page at a time. The filters and the sort are
 * the server's, over everything, not over the rows already here.
 */
export function useRecentFiles(filters: RecentFilesFilters, sorting: SortingState) {
  const { polkadotAddress } = useWalletAuth();
  const params = recentFilesParams(filters, sorting);
  const fileSizes = filters.fileSizes ?? [];

  const query = useInfiniteQuery({
    queryKey: [RECENT_FILES_QUERY_KEY, polkadotAddress, params, fileSizes],
    queryFn: ({ pageParam }) => readPage(polkadotAddress ?? "", params, fileSizes, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last) => last.next,
    enabled: Boolean(polkadotAddress),
    staleTime: 10_000,
    refetchOnWindowFocus: true,
    // Asked of Rust also without a connection: it answers with an error the
    // list can show, where a held back question would load for ever.
    networkMode: "always",
  });

  // Files that finish syncing are on the server a moment later. A running sync
  // says so every few seconds, so one read answers everything in between.
  const { refetch, fetchNextPage, hasNextPage, isFetchingNextPage } = query;
  useEffect(() => {
    let timer: number | null = null;
    const soon = () => {
      timer ??= window.setTimeout(() => {
        timer = null;
        void refetch();
      }, SYNC_REFRESH_MS);
    };
    window.addEventListener("sync_files_completed_changed", soon);
    return () => {
      window.removeEventListener("sync_files_completed_changed", soon);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [refetch]);

  const files = useMemo(() => {
    // An upload between two reads moves the pages by a row: the one that then
    // comes twice is listed once. An id is the file's path, so two drives can
    // have it, also under one name (`unclearDrive.ts`).
    const seen = new Set<string>();
    return (query.data?.pages ?? [])
      .flatMap((page) => page.files)
      .filter((file) => {
        const key = `${file.label}::${file.source ? "here" : "online"}::${file.fileId || file.actualFileName}`;
        if (file.isFolder || seen.has(key)) return false;
        seen.add(key);
        return true;
      });
  }, [query.data]);

  const loadMore = useCallback(() => {
    if (!isFetchingNextPage) void fetchNextPage();
  }, [fetchNextPage, isFetchingNextPage]);

  return {
    files,
    isLoading: query.isPending,
    error: query.data ? null : query.error,
    refetch,
    hasMore: Boolean(hasNextPage),
    loadMore,
    isLoadingMore: isFetchingNextPage,
  };
}
