import { useCallback } from "react";
import { atom, useAtom } from "jotai";
import type { SortingState } from "@tanstack/react-table";

/**
 * The order each page's files were last sorted by, for this session: leaving
 * My Drive for the Overview and coming back keeps "Size, largest first".
 * In memory only, keyed by page; a restart starts from each page's default,
 * as Finder's per-window sort would after the window closes.
 */
export const sessionSortAtom = atom<Readonly<Record<string, SortingState>>>({});

const NO_SORT: SortingState = [];

/** The page's remembered order and its setter. */
export function useSessionSort(pageKey: string): [SortingState, (next: SortingState) => void] {
  const [sorts, setSorts] = useAtom(sessionSortAtom);
  const sorting = sorts[pageKey] ?? NO_SORT;
  const setSorting = useCallback(
    (next: SortingState) => setSorts((prev) => ({ ...prev, [pageKey]: next })),
    [pageKey, setSorts],
  );
  return [sorting, setSorting];
}
