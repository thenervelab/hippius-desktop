"use client";

import type { ComponentProps } from "react";

import { cn } from "@/lib/utils";

import FilterPills from "./FilterPills";
import StorageStateList from "./storage-stats";
import ViewModeToggle, { type ViewMode } from "./ViewModeToggle";

/**
 * The right half of the files card's line, as every list of files draws it:
 * total storage and number of files, the filters, then list or cards. Pass it
 * as `FilesPanel`'s `controls`.
 *
 * A figure that is left out (or could not be read) goes with its separator,
 * and a list with nothing to filter passes no `filters`.
 */
export default function FilesToolbar({
  storage,
  storageLabel,
  fileCount,
  filters,
  viewMode,
  onViewModeChange,
}: {
  /** Already worded ("2.4 GB"): sizes are Rust's strings or `formatBytes`. */
  storage?: string;
  storageLabel?: string;
  fileCount?: number | string;
  filters?: ComponentProps<typeof FilterPills>;
  viewMode: ViewMode;
  onViewModeChange: (mode: ViewMode) => void;
}) {
  return (
    <>
      {/* The figures give way first (a side panel is open): the filters and the
          view switch then stay on the title's line. A shared drive's Added by
          filter needs that room sooner. */}
      <div className={cn("hidden", filters?.addedByOptions ? "@[880px]:contents" : "@[760px]:contents")}>
        <StorageStateList storageUsed={storage} storageLabel={storageLabel} numberOfFiles={fileCount} />
      </div>
      {filters ? <FilterPills {...filters} /> : null}
      <ViewModeToggle viewMode={viewMode} setViewMode={onViewModeChange} />
    </>
  );
}
