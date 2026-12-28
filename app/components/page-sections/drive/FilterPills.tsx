"use client";

import React from "react";
import FileExtensionSelector from "./filter-dialog-content/FileExtensionSelector";
import DateRangeSelector from "./filter-dialog-content/DateRangeSelector";
import EnhancedFileSizeSelector from "./filter-dialog-content/EnhancedFileSizeSelector";
import AddedByFilter, { type UploaderOption } from "./AddedByFilter";
import { FILTER_PILL_TRIGGER } from "@/components/ui/filter-pill";
import { cn } from "@/app/lib/utils";
import type { FileExtension } from "@/app/lib/utils/fileTypeMapper";
import type { DateRange } from "@/app/lib/types/dateRange";

interface FilterPillsProps {
  selectedFileExtension?: FileExtension;
  selectedDateRange?: DateRange;
  selectedFileSizes: number[];
  excludedOnly?: boolean;
  onFileExtensionChange: (extension: FileExtension | undefined) => void;
  onDateRangeChange: (range: DateRange | undefined) => void;
  onFileSizesChange: (sizes: number[]) => void;
  onExcludedOnlyChange?: (excludedOnly: boolean) => void;
  /** Whether the Excluded chip is worth offering — see
   *  `shouldOfferExcludedFilter`. A drive that excludes nothing gets a
   *  filter that can only ever return nothing. */
  showExcludedFilter?: boolean;
  /** Shared-drive "Added by" picker — only when the open drive is shared. */
  addedByOptions?: UploaderOption[];
  selectedUploadedBy?: string;
  onUploadedByChange?: (ss58: string | undefined) => void;
  className?: string;
}

/**
 * Filter pills row above the files table. Hosts the three console-style
 * selectors: File Type (specific extension), File Size (range buckets),
 * Date Range — plus "Added by" inside a shared drive.
 */
const FilterPills: React.FC<FilterPillsProps> = ({
  selectedFileExtension,
  selectedDateRange,
  selectedFileSizes,
  excludedOnly = false,
  onFileExtensionChange,
  onDateRangeChange,
  onFileSizesChange,
  onExcludedOnlyChange,
  showExcludedFilter = false,
  addedByOptions,
  selectedUploadedBy,
  onUploadedByChange,
  className = "",
}) => {
  return (
    <div className={cn("flex min-h-8 flex-wrap items-center gap-3", className)}>
      <FileExtensionSelector
        selectedExtension={selectedFileExtension}
        onExtensionSelect={onFileExtensionChange}
      />

      <EnhancedFileSizeSelector
        selectedSizes={selectedFileSizes}
        onSizesSelect={onFileSizesChange}
      />

      <DateRangeSelector
        selectedRange={selectedDateRange}
        onRangeSelect={onDateRangeChange}
      />

      {addedByOptions && onUploadedByChange ? (
        <AddedByFilter
          options={addedByOptions}
          value={selectedUploadedBy}
          onChange={onUploadedByChange}
        />
      ) : null}

      {onExcludedOnlyChange && showExcludedFilter && (
        <button
          type="button"
          aria-pressed={excludedOnly}
          onClick={() => onExcludedOnlyChange(!excludedOnly)}
          className={cn(
            FILTER_PILL_TRIGGER,
            "px-2.5",
            excludedOnly && "bg-drive-nav-active hover:bg-drive-nav-active",
          )}
        >
          Excluded
        </button>
      )}
    </div>
  );
};

export default FilterPills;
