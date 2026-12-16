"use client";

import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Check } from "lucide-react";

import {
  FILTER_PILL_CONTENT,
  FILTER_PILL_ITEM,
  FILTER_PILL_TRIGGER,
  FilterPillChevron,
} from "@/components/ui/filter-pill";
import { cn } from "@/lib/utils";

import type { SharedDrivesFilter } from "./sharedDrivesState";

export const SHARED_DRIVES_FILTER_LABEL = "Filter shared drives";

export interface SharedDrivesFilterOption {
  value: SharedDrivesFilter;
  label: string;
  /** Left out when the list that fills it could not be loaded. */
  count?: number;
}

/**
 * Which shared drives the list shows: all, the ones shared with you, or the
 * ones you shared. The pill names the choice; each row in its menu carries
 * its count.
 */
export default function SharedDrivesFilterMenu({
  options,
  value,
  onChange,
}: {
  options: readonly SharedDrivesFilterOption[];
  value: SharedDrivesFilter;
  onChange: (value: SharedDrivesFilter) => void;
}) {
  const selected = options.find((option) => option.value === value) ?? options[0];
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          data-testid="shared-drives-filter"
          aria-label={`${SHARED_DRIVES_FILTER_LABEL}: ${selected.label}`}
          className={cn(FILTER_PILL_TRIGGER, "max-w-[220px]")}
        >
          <span className="truncate leading-5">{selected.label}</span>
          <FilterPillChevron />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="end" aria-label={SHARED_DRIVES_FILTER_LABEL} className={FILTER_PILL_CONTENT}>
        <DropdownMenu.RadioGroup
          value={selected.value}
          onValueChange={(next) => onChange(next as SharedDrivesFilter)}
        >
          {options.map((option) => (
            <DropdownMenu.RadioItem
              key={option.value}
              value={option.value}
              aria-label={option.count === undefined ? option.label : `${option.label} (${option.count})`}
              className={FILTER_PILL_ITEM}
            >
              <span className="flex size-4 items-center justify-center">
                {option.value === selected.value ? <Check className="size-3.5" /> : null}
              </span>
              <span className="flex-1 truncate">{option.label}</span>
              {option.count === undefined ? null : (
                <span className="tabular-nums text-drive-text-muted">{option.count}</span>
              )}
            </DropdownMenu.RadioItem>
          ))}
        </DropdownMenu.RadioGroup>
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  );
}
