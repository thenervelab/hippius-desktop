// NOTE: this directory holds TWO unrelated selects. This file default-exports
// the COMPACT chart-style select (homepage/billing range pickers). The
// dialog-style, input-shell select used in modals is the NAMED export in
// `./Select.tsx` — `import { Select } from "@/components/ui/select/Select"`.
// Importing `{ Select }` from this barrel resolves to undefined and renders
// "Element type is invalid" at runtime.
import React from "react";
import * as RadixSelect from "@radix-ui/react-select";
import { Icons } from "@/components/ui";
import { cn } from "@/app/lib/utils";
import {
  SELECT_CONTENT_CLASS,
  SELECT_ITEM_CLASS,
  SELECT_SCROLL_BUTTON_CLASS,
} from "./selectClasses";

export type Option = {
  value: string;
  label: string;
  disabled?: boolean;
};

type RadixSelectProps = {
  options: Option[];
  value: string;
  onValueChange: (value: string) => void;
  placeholder?: string;
  label?: string;
  triggerClassName?: string;
  contentClassName?: string;
  className?: string;
};

const Select: React.FC<RadixSelectProps> = ({
  options,
  value,
  onValueChange,
  placeholder = "Select an option",
  label,
  triggerClassName = "",
  contentClassName = "",
  className = "",
}) => {
  const selectedOption = options.find((opt) => opt.value === value);
  const selectedLabel = selectedOption?.label;
  const displayLabel = selectedLabel
    ? selectedLabel.replace(/^Last (\d+ Days)$/i, "$1")
    : undefined;

  return (
    <div className={cn("inline-block relative", className)}>
      {label && (
        <label className="mb-1 block text-body-04 text-drive-text-muted">{label}</label>
      )}
      <RadixSelect.Root
        value={value}
        onValueChange={onValueChange}
        defaultOpen={false}
      >
        <RadixSelect.Trigger
          className={cn(
            "group flex h-9 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-drive-border bg-drive-raised px-2.5 text-body-03 text-drive-text outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40",
            triggerClassName,
          )}
          aria-label={label}
        >
          <RadixSelect.Value placeholder={placeholder}>
            {displayLabel}
          </RadixSelect.Value>
          <RadixSelect.Icon className="size-4 text-drive-icon">
            <Icons.ChevronDown className="transition-transform duration-200 group-data-[state=open]:rotate-180" />
          </RadixSelect.Icon>
        </RadixSelect.Trigger>

        <RadixSelect.Portal>
          <RadixSelect.Content
            side="bottom"
            position="popper"
            sideOffset={4}
            avoidCollisions={true}
            className={cn(
              "z-[100] mt-1 w-[6.875rem]",
              SELECT_CONTENT_CLASS,
              contentClassName,
            )}
          >
            <RadixSelect.ScrollUpButton className={cn(SELECT_SCROLL_BUTTON_CLASS, "rotate-180")}>
              <Icons.ChevronDown className="h-4 w-4" />
            </RadixSelect.ScrollUpButton>
            <RadixSelect.Viewport className="max-h-80 min-w-[11.25rem] overflow-auto p-1">
              {options.map((opt) => (
                <RadixSelect.Item
                  key={opt.value}
                  value={opt.value}
                  disabled={opt.disabled}
                  className={cn(SELECT_ITEM_CLASS, "px-2.5 py-2 text-body-04")}
                >
                  <RadixSelect.ItemText>{opt.label}</RadixSelect.ItemText>
                </RadixSelect.Item>
              ))}
            </RadixSelect.Viewport>
            <RadixSelect.ScrollDownButton className={SELECT_SCROLL_BUTTON_CLASS}>
              <Icons.ChevronDown className="h-4 w-4" />
            </RadixSelect.ScrollDownButton>
          </RadixSelect.Content>
        </RadixSelect.Portal>
      </RadixSelect.Root>
    </div>
  );
};

export default Select;
