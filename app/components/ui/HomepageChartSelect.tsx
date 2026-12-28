"use client";

import * as React from "react";
import * as SelectPrimitive from "@radix-ui/react-select";
import { Check, ChevronDown } from "lucide-react";

import { FILTER_CHIP_TRIGGER } from "@/components/ui/filter-chips/filter-chip-styles";
import {
  SELECT_CONTENT_CLASS,
  SELECT_ITEM_CLASS,
} from "@/components/ui/select/selectClasses";
import { cn } from "@/lib/utils";

/* Compact pill-style select used for time-range filters on stat cards.
 * Ported from hippius-web's HomepageChartSelect but written directly
 * against Radix so we don't need to also port web's higher-level
 * `Select` wrapper — the desktop already has its own Select variants
 * with a different API. */

export interface ChartSelectOption {
  value: string;
  label: string;
}

interface HomepageChartSelectProps {
  options: ChartSelectOption[];
  value: string;
  onValueChange: (value: string) => void;
  className?: string;
  /**
   * Shown (muted) on the trigger when `value` matches no option — e.g. an
   * unset conflict resolution. Charts always have a value, so omitting it keeps
   * the original behaviour.
   */
  placeholder?: string;
  /**
   * Freeze the control — used while an action the selection feeds is already
   * in flight, so the value on screen still matches what was submitted.
   */
  disabled?: boolean;
}

const HomepageChartSelect: React.FC<HomepageChartSelectProps> = ({
  options,
  value,
  onValueChange,
  className,
  placeholder,
  disabled,
}) => {
  const selected = options.find((o) => o.value === value);

  return (
    <SelectPrimitive.Root
      value={value}
      onValueChange={onValueChange}
      disabled={disabled}
    >
      <SelectPrimitive.Trigger
        className={cn(
          disabled && "cursor-not-allowed opacity-50",
          FILTER_CHIP_TRIGGER,
          "w-fit min-w-[112px] justify-between outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40",
          className,
        )}
      >
        <span
          className={cn(
            "truncate pr-0.5",
            !selected && placeholder && "text-drive-text-muted",
          )}
        >
          {selected?.label ?? placeholder ?? value}
        </span>
        <SelectPrimitive.Icon asChild>
          <ChevronDown className="size-3.5 text-drive-icon" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>

      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          sideOffset={6}
          className={cn("z-[100] min-w-[156px]", SELECT_CONTENT_CLASS)}
        >
          <SelectPrimitive.Viewport className="p-1">
            {options.map((opt) => (
              <SelectPrimitive.Item
                key={opt.value}
                value={opt.value}
                className={cn(
                  SELECT_ITEM_CLASS,
                  "justify-between gap-2 px-2.5 py-2 font-mono text-mono-label uppercase",
                )}
              >
                <SelectPrimitive.ItemText>{opt.label}</SelectPrimitive.ItemText>
                <SelectPrimitive.ItemIndicator>
                  <Check className="size-3.5 text-drive-accent-link" />
                </SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
};

export default HomepageChartSelect;
