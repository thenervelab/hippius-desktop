"use client";

// The dialog-style, input-shell select (named export) used by modals — VM
// creation, support tickets, the share modal. Not to be confused with the
// sibling `./index.tsx`, which DEFAULT-exports a compact chart-style select.
import * as React from "react";
import * as SelectPrimitive from "@radix-ui/react-select";
import { ChevronDown, Loader } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  SELECT_CONTENT_CLASS,
  SELECT_ITEM_CLASS,
  SELECT_NOTE_CLASS,
  SELECT_SCROLL_BUTTON_CLASS,
  SELECT_TRIGGER_CLASS,
  SELECT_TRIGGER_INVALID_CLASS,
  SELECT_TRIGGER_MINIMAL_CLASS,
} from "./selectClasses";

export type SelectOption = {
  value: string;
  label: string;
  description?: string;
  disabled?: boolean;
  /** Shown on hover, for example why a disabled option cannot be picked. */
  title?: string;
};

export interface SelectProps {
  options: SelectOption[];
  value?: string;
  onValueChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  isLoading?: boolean;
  emptyMessage?: string;
  /** Removes scroll buttons and outer shadow — use for compact/inline selects */
  minimal?: boolean;
  className?: string;
  triggerClassName?: string;
  contentClassName?: string;
  itemClassName?: string;
  valueClassName?: string;
  ariaLabel?: string;
  /** Put on the trigger so a visible `<label htmlFor>` can name the select. */
  id?: string;
  "aria-invalid"?: boolean | "true" | "false";
  /**
   * `compact`: a 34px trigger with 13px text and a small chevron, and a
   * tighter menu (13px labels, 12px descriptions) for selects that sit in a
   * row beside other controls, such as a role picker. Default is the 40px
   * form-field select.
   */
  size?: "default" | "compact";
  /**
   * `quiet`: no border, fill or ring until hover or focus, so a select in a
   * list row reads as a value with a caret (a person's role) rather than a
   * form field. Compact only in practice.
   */
  chrome?: "field" | "quiet";
}

/**
 * The trigger's text colour: the value a select holds reads as normal text
 * in both themes. Exported for the test that pins it.
 */
export const SELECT_VALUE_TEXT = "text-drive-text";

const Select = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Trigger>,
  SelectProps
>(
  (
    {
      options,
      value,
      onValueChange,
      placeholder = "Select an option",
      disabled = false,
      isLoading = false,
      emptyMessage,
      minimal = false,
      className,
      triggerClassName,
      contentClassName,
      itemClassName,
      valueClassName,
      ariaLabel,
      id,
      "aria-invalid": ariaInvalid,
      size = "default",
      chrome = "field",
    },
    ref,
  ) => {
    const [isOpen, setIsOpen] = React.useState(false);
    const isInvalid = ariaInvalid === true || ariaInvalid === "true";
    const compact = size === "compact";
    const quiet = chrome === "quiet";

    return (
      <div className={cn("w-full", className)}>
        <SelectPrimitive.Root
          value={value}
          onValueChange={onValueChange}
          disabled={disabled || isLoading}
          onOpenChange={setIsOpen}
        >
          <SelectPrimitive.Trigger
            ref={ref}
            id={id}
            aria-label={ariaLabel ?? placeholder}
            aria-invalid={ariaInvalid}
            className={cn(
              SELECT_TRIGGER_CLASS,
              compact && "h-[34px] gap-1 text-[13px] font-medium leading-5 tracking-normal",
              quiet &&
                "border-transparent bg-transparent shadow-none hover:border-drive-border hover:bg-drive-surface focus-visible:border-drive-accent data-[state=open]:border-drive-border data-[state=open]:bg-drive-surface",
              // The chosen value is ordinary text in both themes. Only the
              // placeholder is muted, and a disabled select dims as a whole
              // (opacity), so a value never borrows the placeholder's grey
              // and reads as disabled in light mode.
              SELECT_VALUE_TEXT,
              isInvalid && SELECT_TRIGGER_INVALID_CLASS,
              minimal && SELECT_TRIGGER_MINIMAL_CLASS,
              triggerClassName,
            )}
          >
            <span
              className={cn(
                "min-w-0 flex-1 truncate text-left",
                valueClassName,
              )}
            >
              <SelectPrimitive.Value placeholder={placeholder} />
            </span>

            <SelectPrimitive.Icon asChild>
              {isLoading ? (
                <Loader className="size-4 shrink-0 animate-spin text-drive-icon" />
              ) : (
                <ChevronDown
                  className={cn(
                    "shrink-0 text-drive-icon transition-transform duration-200",
                    compact ? "size-3.5" : "size-4",
                    isOpen && "rotate-180",
                  )}
                />
              )}
            </SelectPrimitive.Icon>
          </SelectPrimitive.Trigger>

          <SelectPrimitive.Portal>
            <SelectPrimitive.Content
              position="popper"
              sideOffset={4}
              // A compact select sits at the right of a row: its menu lines
              // up with the trigger's right edge so it never runs off it.
              align={compact ? "end" : "start"}
              collisionPadding={8}
              className={cn(
                // Portalled to <body>, so it must outrank every layer a
                // select can sit in: FramedDialog's full-screen content
                // (z-[61]) and the side panels' narrow-window sheet
                // (`SidePanel`, z-[1003]), where Link settings' Expiry and
                // Manage access's role selects live. Below either, the list
                // opens invisibly behind it (only the chevron flips).
                "z-[1010]",
                SELECT_CONTENT_CLASS,
                contentClassName,
              )}
            >
              <SelectPrimitive.ScrollUpButton
                className={cn(SELECT_SCROLL_BUTTON_CLASS, minimal && "hidden")}
              >
                <ChevronDown className="size-4 rotate-180" />
              </SelectPrimitive.ScrollUpButton>

              <SelectPrimitive.Viewport
                className={cn(
                  "max-h-64 min-w-[var(--radix-select-trigger-width)] p-1",
                  compact && "min-w-[max(var(--radix-select-trigger-width),208px)] max-w-[280px]",
                  minimal && "overflow-y-auto",
                )}
              >
                {isLoading ? (
                  <SelectPrimitive.Item
                    value="__loading__"
                    disabled
                    className={SELECT_NOTE_CLASS}
                  >
                    <SelectPrimitive.ItemText>
                      <Loader className="size-4 animate-spin" />
                    </SelectPrimitive.ItemText>
                  </SelectPrimitive.Item>
                ) : options.length === 0 ? (
                  <SelectPrimitive.Item
                    value="__empty__"
                    disabled
                    className={SELECT_NOTE_CLASS}
                  >
                    <SelectPrimitive.ItemText>
                      {emptyMessage ?? "No options available"}
                    </SelectPrimitive.ItemText>
                  </SelectPrimitive.Item>
                ) : (
                  options.map((option) => (
                    <SelectPrimitive.Item
                      key={option.value}
                      value={option.value}
                      disabled={option.disabled}
                      title={option.title}
                      className={cn(
                        SELECT_ITEM_CLASS,
                        compact
                          ? "px-2.5 py-1.5 text-[13px] font-medium leading-5"
                          : "px-2.5 py-2 text-body-03",
                        itemClassName,
                      )}
                    >
                      <div className="flex min-w-0 w-full flex-col">
                        <SelectPrimitive.ItemText>
                          {option.label}
                        </SelectPrimitive.ItemText>
                        {option.description && (
                          <span
                            className={cn(
                              "text-xs leading-4 tracking-normal text-drive-text-muted",
                              compact ? "font-normal" : "font-mono truncate",
                            )}
                          >
                            {option.description}
                          </span>
                        )}
                      </div>
                    </SelectPrimitive.Item>
                  ))
                )}
              </SelectPrimitive.Viewport>

              <SelectPrimitive.ScrollDownButton
                className={cn(SELECT_SCROLL_BUTTON_CLASS, minimal && "hidden")}
              >
                <ChevronDown className="size-4" />
              </SelectPrimitive.ScrollDownButton>
            </SelectPrimitive.Content>
          </SelectPrimitive.Portal>
        </SelectPrimitive.Root>
      </div>
    );
  },
);

Select.displayName = "Select";
export { Select };
