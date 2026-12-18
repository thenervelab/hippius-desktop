"use client";

import React from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Check, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { MENU_GROUP_LABEL_CLASS, MENU_SEPARATOR_CLASS } from "@/components/ui/dropdown-menu";
import {
  FILTER_PILL_CONTENT,
  FILTER_PILL_ITEM,
  FILTER_PILL_TRIGGER,
  FilterPillChevron,
} from "@/components/ui/filter-pill";
import {
  Document,
  Video,
  Image,
  PDF,
  Presentation,
  Sheet,
  SVG,
  Terminal,
  File,
  CentralizedDataBase,
} from "@/components/ui/icons";
import {
  getFileExtensions,
  type FileExtension,
} from "@/app/lib/utils/fileTypeMapper";

/**
 * Console-equivalent extension dropdown for the desktop drive filters.
 *
 * UI shape mirrors `hippius-console`'s `FileExtensionSelector`: a single
 * "File Type" trigger, a dropdown grouped by category (Video, Image,
 * Document, Spreadsheet, Presentation, Code, Database), and a single-
 * select model with a "Clear type filter" item at the top when something
 * is already selected. This replaces the desktop's previous coarse
 * multi-select category list so a search/filter session matches whatever
 * the user is used to from the web app.
 */
const ICON_BY_NAME: Record<string, React.FC<Record<string, unknown>>> = {
  video: Video,
  image: Image,
  pdf: PDF,
  document: Document,
  file: File,
  sheet: Sheet,
  presentation: Presentation,
  code: Terminal,
  database: CentralizedDataBase,
  svg: SVG,
};

interface FileExtensionSelectorProps {
  /** Currently-selected extension (e.g. "mp4"), or undefined for "all". */
  selectedExtension?: FileExtension;
  /** Fires with the new selection (undefined to clear). */
  onExtensionSelect?: (extension: FileExtension | undefined) => void;
}

const FileExtensionSelector: React.FC<FileExtensionSelectorProps> = ({
  selectedExtension,
  onExtensionSelect,
}) => {
  const extensions = getFileExtensions();

  const handleToggle = (extension: FileExtension) => {
    if (selectedExtension === extension) {
      onExtensionSelect?.(undefined);
    } else {
      onExtensionSelect?.(extension);
    }
  };

  const triggerText = (() => {
    if (!selectedExtension) return "File Type";
    const ext = extensions.find((e) => e.value === selectedExtension);
    return ext?.label ?? "File Type";
  })();

  // Group preserves insertion order from `getFileExtensions` so categories
  // surface in the same order the console renders them.
  const grouped = extensions.reduce<Record<string, typeof extensions>>(
    (acc, ext) => {
      if (!acc[ext.category]) acc[ext.category] = [];
      acc[ext.category].push(ext);
      return acc;
    },
    {},
  );

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button className={FILTER_PILL_TRIGGER} type="button">
          <span className="leading-5">{triggerText}</span>
          <FilterPillChevron />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          sideOffset={4}
          align="start"
          className={FILTER_PILL_CONTENT}
        >
          {selectedExtension && (
            <>
              <DropdownMenu.Item
                className={cn(FILTER_PILL_ITEM, "text-drive-danger")}
                onSelect={(e) => {
                  e.preventDefault();
                  onExtensionSelect?.(undefined);
                }}
              >
                <X className="size-3.5" />
                <span>Clear type filter</span>
              </DropdownMenu.Item>
              <div className={MENU_SEPARATOR_CLASS} />
            </>
          )}
          {Object.entries(grouped).map(([category, exts]) => (
            <div key={category} className="flex flex-col gap-0.5">
              <div className={MENU_GROUP_LABEL_CLASS}>
                {category}
              </div>
              {exts.map((ext) => {
                const IconComponent = ICON_BY_NAME[ext.icon];
                return (
                  <DropdownMenu.CheckboxItem
                    key={ext.value}
                    className={FILTER_PILL_ITEM}
                    checked={selectedExtension === ext.value}
                    onSelect={(e) => {
                      e.preventDefault();
                      handleToggle(ext.value);
                    }}
                  >
                    {/* Drawn only: the item itself is the checkbox. */}
                    <span
                      aria-hidden
                      data-state={selectedExtension === ext.value ? "checked" : "unchecked"}
                      className="flex size-4 shrink-0 items-center justify-center rounded border border-drive-text-subtle/80 bg-drive-surface transition-colors data-[state=checked]:border-drive-accent data-[state=checked]:bg-drive-accent"
                    >
                      {selectedExtension === ext.value && <Check className="size-4 text-drive-on-accent" />}
                    </span>
                    {IconComponent && (
                      <IconComponent className="size-4 text-drive-icon" />
                    )}
                    <span>{ext.label}</span>
                  </DropdownMenu.CheckboxItem>
                );
              })}
            </div>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
};

export default FileExtensionSelector;
