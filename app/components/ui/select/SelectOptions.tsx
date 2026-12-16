"use client";

import * as React from "react";
import * as SelectPrimitive from "@radix-ui/react-select";

import { ChevronDown, Image as ImageIcon, Loader } from "@/components/ui/icons";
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
  imageUrl?: string;
};

interface SelectOptionImageProps {
  option: SelectOption;
}

const SelectOptionImage: React.FC<SelectOptionImageProps> = ({ option }) => {
  const [hasError, setHasError] = React.useState(false);
  const shouldShowImage = Boolean(option.imageUrl) && !hasError;

  return (
    <span className="flex size-[23px] shrink-0 items-center justify-center overflow-hidden rounded-[4px] border border-drive-border bg-drive-muted">
      {shouldShowImage ? (
        <img
          src={option.imageUrl}
          alt={option.label}
          className="size-full object-contain p-[2px]"
          onError={() => setHasError(true)}
        />
      ) : (
        <ImageIcon className="size-[14px] text-drive-icon" />
      )}
    </span>
  );
};

export interface SelectOptionsProps {
  options: SelectOption[];
  value?: string;
  onValueChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  isLoading?: boolean;
  emptyMessage?: string;
  minimal?: boolean;
  className?: string;
  triggerClassName?: string;
  contentClassName?: string;
  itemClassName?: string;
  valueClassName?: string;
  ariaLabel?: string;
  "aria-invalid"?: boolean | "true" | "false";
  optionLayout?: "default" | "image";
}

const SelectOptions = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Trigger>,
  SelectOptionsProps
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
      "aria-invalid": ariaInvalid,
      optionLayout = "default",
    },
    ref
  ) => {
    const [isOpen, setIsOpen] = React.useState(false);
    const isInvalid = ariaInvalid === true || ariaInvalid === "true";
    const selectedOption = options.find((option) => option.value === value);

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
            aria-label={ariaLabel ?? placeholder}
            aria-invalid={ariaInvalid}
            className={cn(
              SELECT_TRIGGER_CLASS,
              "text-drive-text",
              isInvalid && SELECT_TRIGGER_INVALID_CLASS,
              minimal && SELECT_TRIGGER_MINIMAL_CLASS,
              triggerClassName
            )}
          >
            <div className="flex min-w-0 flex-1 items-center gap-2">
              {optionLayout === "image" && selectedOption ? (
                <SelectOptionImage option={selectedOption} />
              ) : null}

              <span
                className={cn(
                  "min-w-0 flex-1 truncate text-left",
                  valueClassName
                )}
              >
                <SelectPrimitive.Value placeholder={placeholder} />
              </span>
            </div>

            <SelectPrimitive.Icon asChild>
              {isLoading ? (
                <Loader className="size-4 shrink-0 animate-spin text-drive-icon" />
              ) : (
                <ChevronDown
                  className={cn(
                    "size-4 shrink-0 text-drive-icon transition-transform duration-200",
                    isOpen && "rotate-180"
                  )}
                />
              )}
            </SelectPrimitive.Icon>
          </SelectPrimitive.Trigger>

          <SelectPrimitive.Portal>
            <SelectPrimitive.Content
              position="popper"
              sideOffset={4}
              className={cn(
                "z-[80]",
                SELECT_CONTENT_CLASS,
                contentClassName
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
                  minimal && "overflow-y-auto"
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
                      {emptyMessage || "No options available"}
                    </SelectPrimitive.ItemText>
                  </SelectPrimitive.Item>
                ) : (
                  options.map((option) => (
                    <SelectPrimitive.Item
                      key={option.value}
                      value={option.value}
                      disabled={option.disabled}
                      className={cn(
                        SELECT_ITEM_CLASS,
                        "px-2.5 py-2 text-body-03",
                        itemClassName
                      )}
                    >
                      <div className="flex min-w-0 w-full items-center gap-2">
                        {optionLayout === "image" ? (
                          <SelectOptionImage option={option} />
                        ) : null}

                        <div className="flex min-w-0 w-full flex-col">
                          <SelectPrimitive.ItemText>
                            {option.label}
                          </SelectPrimitive.ItemText>
                          {option.description && (
                            <span className="flex min-w-0 w-full font-sans text-xs leading-4 tracking-normal text-drive-text-muted">
                              <span className="truncate">
                                {option.description.length > 16
                                  ? option.description.slice(0, -8)
                                  : option.description}
                              </span>
                              {option.description.length > 16 && (
                                <span className="shrink-0">
                                  {option.description.slice(-8)}
                                </span>
                              )}
                            </span>
                          )}
                        </div>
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
  }
);

SelectOptions.displayName = "SelectOptions";

export { SelectOptions };
