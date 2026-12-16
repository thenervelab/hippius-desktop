"use client";

import React, { useState } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import * as Dialog from "@radix-ui/react-dialog";
import { Icons } from "@/components/ui";
import { Check, X } from "lucide-react";
import { FileSizeSelector } from "./FileSizeSelector";
import {
  FILTER_PILL_CONTENT,
  FILTER_PILL_ITEM,
  FILTER_PILL_TRIGGER,
  FilterPillChevron,
} from "@/components/ui/filter-pill";
import { cn } from "@/lib/utils";
import { MENU_SEPARATOR_CLASS } from "@/components/ui/dropdown-menu";

// Predefined file size options in bytes
// Using different approach: min/max ranges instead of single values
// Predefined file size options using SI units (1000-based), consistent with formatBytes
const fileSizeOptions = [
  { value: 1, label: "Small", description: "< 1 MB" },
  { value: 1_000_000, label: "Medium", description: "1 MB - 100 MB" },
  { value: 100_000_000, label: "Large", description: "100 MB - 1 GB" },
  { value: 1_000_000_000, label: "Very Large", description: "> 1 GB" },
  { value: -1, label: "Custom", description: "Filter Custom Size" },
];

interface EnhancedFileSizeSelectorProps {
  selectedSizes?: number[];
  onSizesSelect?: (sizes: number[]) => void;
}

const EnhancedFileSizeSelector: React.FC<EnhancedFileSizeSelectorProps> = ({
  selectedSizes = [],
  onSizesSelect,
}) => {
  const [isCustomDialogOpen, setIsCustomDialogOpen] = useState(false);
  const [customSize, setCustomSize] = useState(0);
  const [customUnit, setCustomUnit] = useState("GB");

  const handleSizeToggle = (size: number) => {
    if (size === -1) {
      // Handle custom size option
      setIsCustomDialogOpen(true);
      return;
    }

    const newSelectedSizes = selectedSizes.includes(size)
      ? selectedSizes.filter((s) => s !== size)
      : [...selectedSizes, size];
    onSizesSelect?.(newSelectedSizes);
  };

  const handleCustomSizeApply = () => {
    if (customSize > 0) {
      const newSelectedSizes = [
        ...selectedSizes.filter((s) => s >= 0),
        customSize,
      ]; // Remove any existing custom size and add new one
      onSizesSelect?.(newSelectedSizes);
    }
    setIsCustomDialogOpen(false);
  };

  const getDisplayText = () => {
    if (selectedSizes.length === 0) return "Size";
    if (selectedSizes.length === 1) {
      const size = selectedSizes[0];
      // Check if it's a predefined option
      const selectedOption = fileSizeOptions.find(
        (option) => option.value === size,
      );
      if (selectedOption && selectedOption.value !== -1) {
        return selectedOption.label;
      }
      // It's a custom size, format it nicely
      const formatCustomSize = (bytes: number) => {
        const units = ["B", "KB", "MB", "GB", "TB"];
        let size = bytes;
        let unitIndex = 0;
        while (size >= 1024 && unitIndex < units.length - 1) {
          size /= 1024;
          unitIndex++;
        }
        return `${size.toFixed(size < 10 ? 1 : 0)} ${units[unitIndex]}`;
      };
      return formatCustomSize(size);
    }
    // For multiple selections, show the labels separated by commas
    const labels = selectedSizes
      .map((size) => {
        const option = fileSizeOptions.find((option) => option.value === size);
        if (option && option.value !== -1) {
          return option.label;
        }
        // Format custom size
        const units = ["B", "KB", "MB", "GB", "TB"];
        let sizeValue = size;
        let unitIndex = 0;
        while (sizeValue >= 1024 && unitIndex < units.length - 1) {
          sizeValue /= 1024;
          unitIndex++;
        }
        return `${sizeValue.toFixed(sizeValue < 10 ? 1 : 0)} ${units[unitIndex]}`;
      })
      .filter(Boolean);

    if (labels.length <= 2) {
      return labels.join(", ");
    }
    return `${labels.length} sizes selected`;
  };

  return (
    <>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <button type="button" className={FILTER_PILL_TRIGGER}>
            <span className="leading-5">{getDisplayText()}</span>
            <FilterPillChevron />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            sideOffset={4}
            align="start"
            className={cn(FILTER_PILL_CONTENT, "min-w-[13.75rem]")}
          >
            {selectedSizes.length > 0 && (
              <>
                <DropdownMenu.Item
                  className={cn(FILTER_PILL_ITEM, "text-drive-danger")}
                  onSelect={(e) => {
                    e.preventDefault();
                    onSizesSelect?.([]);
                  }}
                >
                  <div className="h-4 w-4 flex items-center justify-center">
                    <X className="h-3.5 w-3.5" />
                  </div>
                  <span>Clear All Sizes</span>
                </DropdownMenu.Item>
                <div className={MENU_SEPARATOR_CLASS} />
              </>
            )}
            {fileSizeOptions.map((option) => {
              const isCheckbox = option.value !== -1;
              const checked = selectedSizes.includes(option.value);
              const body = (
                <>
                  {isCheckbox ? (
                    // Drawn only: the item itself is the checkbox.
                    <span
                      aria-hidden
                      data-state={checked ? "checked" : "unchecked"}
                      className="flex size-4 shrink-0 items-center justify-center rounded border border-drive-text-subtle/80 bg-drive-surface transition-colors data-[state=checked]:border-drive-accent data-[state=checked]:bg-drive-accent"
                    >
                      {checked && <Check className="size-4 text-drive-on-accent" />}
                    </span>
                  ) : (
                    <div className="h-5 w-5 flex items-center justify-center">
                      <Icons.Setting className="size-5 text-drive-accent-link" />
                    </div>
                  )}
                  <div className="flex flex-col flex-1">
                    <span>{option.label}</span>
                    <span className="text-[11px] text-drive-text-subtle">
                      {option.description}
                    </span>
                  </div>
                </>
              );
              const onSelect = (e: Event) => {
                e.preventDefault();
                handleSizeToggle(option.value);
              };
              return isCheckbox ? (
                <DropdownMenu.CheckboxItem
                  key={option.value}
                  className={FILTER_PILL_ITEM}
                  checked={checked}
                  onSelect={onSelect}
                >
                  {body}
                </DropdownMenu.CheckboxItem>
              ) : (
                <DropdownMenu.Item
                  key={option.value}
                  className={FILTER_PILL_ITEM}
                  onSelect={onSelect}
                >
                  {body}
                </DropdownMenu.Item>
              );
            })}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>

      {/* Custom Size Dialog */}
      <Dialog.Root
        open={isCustomDialogOpen}
        onOpenChange={setIsCustomDialogOpen}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 bg-[#000]/50 z-50" />
          <Dialog.Content className="fixed top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 bg-white rounded-lg p-6 shadow-lg z-50 min-w-[25rem] dark:bg-black-primary-bg dark:border dark:border-black-300">
            <Dialog.Title className="text-lg font-semibold text-grey-10 mb-4 dark:text-white">
              Filter Custom Size
            </Dialog.Title>

            <div className="mb-6">
              <FileSizeSelector
                value={customSize}
                onValueChange={setCustomSize}
                onUnitChange={setCustomUnit}
                initialUnit={customUnit}
              />
            </div>

            <div className="flex gap-3 justify-end">
              <button
                onClick={() => setIsCustomDialogOpen(false)}
                className="px-4 py-2 text-grey-50 hover:text-grey-30 transition-colors dark:text-grey-light-100 dark:hover:text-white"
              >
                Cancel
              </button>
              <button
                onClick={handleCustomSizeApply}
                className="px-4 py-2 bg-primary-50 text-white rounded hover:bg-primary-40 transition-colors"
              >
                Apply
              </button>
            </div>

            <Dialog.Close asChild>
              <button
                className="absolute top-3 right-3 text-grey-50 hover:text-grey-30 dark:text-grey-light-100 dark:hover:text-white"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </Dialog.Close>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
};

export default EnhancedFileSizeSelector;
