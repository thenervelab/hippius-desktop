import React from "react";
import { Icons } from "@/components/ui";
import { cn } from "@/lib/utils";
import type { ActiveFilter } from "@/lib/utils/fileFilterUtils";
import {
  FILTER_CHIP_APPLIED,
  FILTER_CHIP_TRIGGER,
} from "@/components/ui/filter-chips";

// The chips render whatever `generateActiveFilters` produces, so the shape
// is owned there. A second local copy silently drifted out of date when a
// new filter kind was added and only surfaced as a typecheck failure.
export type { ActiveFilter };

const CHIP_CLASSES = FILTER_CHIP_APPLIED;
const CHIP_BUTTON_CLASSES = cn(FILTER_CHIP_TRIGGER, "cursor-pointer");

interface FilterChipsProps {
  filters: ActiveFilter[];
  onRemoveFilter: (filter: ActiveFilter) => void;
  className?: string;
  maxVisible?: number;
}

const FilterChips: React.FC<FilterChipsProps> = ({
  filters,
  onRemoveFilter,
  className,
  maxVisible = 5,
}) => {
  const [isExpanded, setIsExpanded] = React.useState(false);

  if (filters.length === 0) return null;

  const visibleFilters = isExpanded ? filters : filters.slice(0, maxVisible);
  const hiddenCount = isExpanded ? 0 : Math.max(0, filters.length - maxVisible);

  return (
    <div className={cn("flex flex-wrap gap-2 items-center", className)}>
      {visibleFilters.map((filter, index) => (
        <div
          key={`${filter.type}-${filter.value}-${index}`}
          className={CHIP_CLASSES}
        >
          <span className="whitespace-nowrap text-drive-text-muted">
            {filter.label}
          </span>
          <span className="whitespace-nowrap text-drive-text">
            {filter.displayValue}
          </span>
          <button
            type="button"
            onClick={() => onRemoveFilter(filter)}
            aria-label={`Remove ${filter.label} filter`}
            className="ml-0.5 inline-flex size-4 items-center justify-center rounded-full text-drive-text-muted transition-colors hover:bg-drive-row-active hover:text-drive-text"
          >
            <Icons.Close className="block size-[8px]" />
          </button>
        </div>
      ))}

      {hiddenCount > 0 && (
        <button
          type="button"
          className={cn(CHIP_BUTTON_CLASSES, "text-drive-accent-link")}
          onClick={() => setIsExpanded(true)}
        >
          <span>+{hiddenCount} more</span>
        </button>
      )}

      {isExpanded && filters.length > maxVisible && (
        <button
          type="button"
          onClick={() => setIsExpanded(false)}
          className={cn(CHIP_BUTTON_CLASSES, "text-drive-accent-link")}
        >
          <span>Show less</span>
        </button>
      )}
    </div>
  );
};

export default FilterChips;
