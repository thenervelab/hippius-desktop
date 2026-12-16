"use client";

/**
 * The compact dropdown the drive toolbars filter with (File type, Size,
 * Date, Added by): a 32px pill trigger and a small menu of choices. One
 * place for its look, so a page that filters by something new (Trash by
 * drive) matches the drive's own filters instead of growing a form select.
 */

import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Check } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";
import { FILTER_CHIP_TRIGGER } from "@/components/ui/filter-chips";

export const FILTER_PILL_TRIGGER = cn(
  FILTER_CHIP_TRIGGER,
  "justify-start gap-[5px] whitespace-nowrap",
);

export const FILTER_PILL_CONTENT = cn(
  "z-50 mt-1 max-h-[400px] min-w-[180px] overflow-y-auto rounded-lg border border-drive-border bg-drive-overlay px-2 py-1 shadow-popover",
);

export const FILTER_PILL_ITEM = cn(
  "group/item flex w-full cursor-pointer items-center gap-2 rounded p-2 text-body-04 text-drive-text-menu outline-none transition-colors",
  "hover:bg-drive-method-hover focus:bg-drive-method-hover",
);

/** The pill's chevron, turned while the menu is open. */
export function FilterPillChevron() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      fill="none"
      className="size-4 shrink-0 transition-transform duration-200 group-data-[state=open]:rotate-180"
    >
      <path d="m3.5 6 4.5 4.5L12.5 6" stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** A menu row with the tick column every filter menu keeps. */
export function FilterPillItem({
  checked,
  onSelect,
  children,
}: {
  checked: boolean;
  onSelect: () => void;
  children: ReactNode;
}) {
  return (
    <DropdownMenu.Item className={FILTER_PILL_ITEM} onSelect={onSelect}>
      <span className="flex size-4 items-center justify-center">
        {checked ? <Check className="size-3.5" /> : null}
      </span>
      {children}
    </DropdownMenu.Item>
  );
}

export interface FilterPillOption<T extends string> {
  value: T;
  label: string;
}

/** Pick one of a few values: the trigger names the current one. */
export function FilterPillSelect<T extends string>({
  ariaLabel,
  value,
  options,
  onValueChange,
  className,
}: {
  ariaLabel: string;
  value: T;
  options: ReadonlyArray<FilterPillOption<T>>;
  onValueChange: (value: T) => void;
  className?: string;
}) {
  const current = options.find((o) => o.value === value) ?? options[0];
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          aria-label={ariaLabel}
          className={cn(FILTER_PILL_TRIGGER, "max-w-[220px]", className)}
        >
          <span className="truncate leading-5">{current?.label}</span>
          <FilterPillChevron />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="end" className={FILTER_PILL_CONTENT}>
        {options.map((o) => (
          <FilterPillItem key={o.value} checked={o.value === value} onSelect={() => onValueChange(o.value)}>
            <span className="flex-1 truncate">{o.label}</span>
          </FilterPillItem>
        ))}
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  );
}
