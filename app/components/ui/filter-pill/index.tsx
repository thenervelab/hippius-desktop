"use client";

/**
 * The compact dropdown the drive toolbars filter with (File type, Size,
 * Date, Added by): a 32px pill trigger and a small menu of choices. One
 * place for its look, so a page that filters by something new (Trash by
 * drive) matches the drive's own filters instead of growing a form select.
 */

import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Check, ChevronDown } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export const FILTER_PILL_TRIGGER = cn(
  "group inline-flex h-8 items-center gap-2 whitespace-nowrap",
  "rounded-[7px] border px-[8px] pr-[10px]",
  "bg-[#fefefe] border-[#e0e0e0]",
  "shadow-[0px_5px_2.3px_0px_rgba(0,0,0,0.03),0px_1px_1.9px_0px_rgba(0,0,0,0.14),0px_0px_1px_0px_rgba(0,0,0,0.16)]",
  "text-[12px] font-medium font-mono uppercase tracking-[-0.24px] leading-[20px]",
  "text-black-700 transition-colors hover:bg-grey-light-700",
  "dark:bg-[rgba(255,255,255,0.02)] dark:border-black-300 dark:text-grey-light-100",
  "dark:shadow-[0px_0px_0px_1px_rgba(0,0,0,1)] dark:hover:bg-black-500",
);

export const FILTER_PILL_CONTENT = cn(
  "z-50 mt-1 max-h-[400px] min-w-[180px] overflow-y-auto rounded-lg border border-grey-dark-100 bg-white px-2 py-1 shadow-menu",
  "dark:border-black-300 dark:bg-black-primary-bg dark:shadow-[0px_0px_0px_1px_black]",
);

export const FILTER_PILL_ITEM = cn(
  "group/item flex w-full cursor-pointer items-center gap-2 rounded p-2 text-xs font-medium text-grey-40 outline-none transition-colors",
  "hover:bg-grey-80 dark:text-grey-dark-800 dark:hover:bg-black-300/40 dark:hover:text-grey-light-100",
  "dark:focus:bg-black-300/40 dark:focus:text-grey-light-100",
);

/** The pill's chevron, turned while the menu is open. */
export function FilterPillChevron() {
  return (
    <ChevronDown className="size-[14px] shrink-0 text-grey-40 transition-transform duration-200 group-data-[state=open]:rotate-180 dark:text-grey-dark-700" />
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
