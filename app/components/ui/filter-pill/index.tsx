"use client";

/**
 * The compact dropdown the drive toolbars filter with (File type, Size,
 * Date, Added by): a 32px pill trigger and a small menu of choices. One
 * place for its look, so a page that filters by something new (Trash by
 * drive) matches the drive's own filters instead of growing a form select.
 */

import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Check } from "lucide-react";
import type { ComponentPropsWithoutRef, ReactNode } from "react";

import { cn } from "@/lib/utils";
import { MENU_ITEM_CLASS, MENU_SURFACE_CLASS } from "@/components/ui/dropdown-menu";
import { FILTER_CHIP_TRIGGER } from "@/components/ui/filter-chips";

export const FILTER_PILL_TRIGGER = cn(
  FILTER_CHIP_TRIGGER,
  "justify-start gap-[5px] whitespace-nowrap",
);

/** The app's one menu look (`ui/dropdown-menu`), with room for a long list to scroll. */
export const FILTER_PILL_CONTENT = cn("z-float mt-1 max-h-[400px] overflow-y-auto", MENU_SURFACE_CLASS);

export const FILTER_PILL_ITEM = cn("group/item w-full", MENU_ITEM_CLASS);

/**
 * The pill's menu, in a portal on <body> like the app's other menus. Drawn
 * in place it sat inside the page's `@container` scroll area, which
 * floating-ui takes for the box a fixed element is placed in and the
 * browser does not, so the menu opened a sidebar's width left of its pill
 * and over the top bar.
 */
export function FilterPillContent({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof DropdownMenu.Content>) {
  return (
    <DropdownMenu.Portal>
      <DropdownMenu.Content className={cn(FILTER_PILL_CONTENT, className)} {...props} />
    </DropdownMenu.Portal>
  );
}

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
      <FilterPillContent align="end">
        {options.map((o) => (
          <FilterPillItem key={o.value} checked={o.value === value} onSelect={() => onValueChange(o.value)}>
            <span className="flex-1 truncate">{o.label}</span>
          </FilterPillItem>
        ))}
      </FilterPillContent>
    </DropdownMenu.Root>
  );
}
