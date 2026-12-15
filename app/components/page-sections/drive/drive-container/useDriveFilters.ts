"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import type { DateRange } from "@/app/lib/types/dateRange";
import type { FileExtension } from "@/app/lib/utils/fileTypeMapper";
import {
  generateActiveFilters,
  ActiveFilter,
} from "@/lib/utils/fileFilterUtils";

import type { BrowsedDrive } from "./useBrowsedDrive";

/** The search term and the chosen filters, before anything reads them. */
export function useDriveFilterState() {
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

  return {
    searchTerm,
    setSearchTerm,
    filterState,
    setFilterState,
    clearSearchAndFilters,
    fileExtensionsCriteria,
  };
}

export type DriveFilterState = ReturnType<typeof useDriveFilterState>;

/** Changing the search and filters, and the chips that show what is on. */
export function useDriveFilterActions({
  filters,
  addedByOptions,
  activeSyncFolderLabel,
  resetScroll,
}: {
  filters: DriveFilterState;
  addedByOptions: BrowsedDrive["addedByOptions"];
  activeSyncFolderLabel: string | null;
  resetScroll: () => void;
}) {
  const { searchTerm, setSearchTerm, filterState, setFilterState } = filters;

  // Active filters state
  const [activeFilters, setActiveFilters] = useState<ActiveFilter[]>([]);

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
    [resetScroll, setFilterState],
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

  // Handle search input change
  const handleSearchChange = useCallback((value: string) => {
    setSearchTerm(value);
  }, [setSearchTerm]);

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

  return {
    activeFilters,
    handleRemoveFilter,
    handleSearchChange,
    handleFileExtensionChange,
    handleDateRangeChange,
    handleFileSizesChange,
    handleExcludedOnlyChange,
    handleUploadedByChange,
  };
}
