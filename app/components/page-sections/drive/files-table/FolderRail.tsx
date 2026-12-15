"use client";

import React from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { preserveClosestScrollPosition } from "./preserveClosestScrollPosition";

/**
 * Inline rail slot rendered at the start of every Name cell.
 *
 * Width is fixed (20px) so folders and files always align icon-to-icon
 * regardless of whether the row is expandable, and so the checkbox that takes
 * the slot while selecting (`RailCheckbox`) moves nothing. Three states:
 * - Folder + interactive: clickable chevron button
 * - Folder + non-interactive (e.g. Recent Files): static chevron icon
 * - File: empty spacer of the same width
 *
 * The Figma calls for no vertical divider between this slot and the
 * file/folder icon, so this lives inside the Name `<td>` rather than
 * in its own column.
 */
export const NameCellExpander = ({
  expanded,
  onToggle,
  interactive,
  isFolder,
}: {
  expanded: boolean;
  onToggle?: () => void;
  interactive: boolean;
  isFolder: boolean;
}) => {
  if (!isFolder) {
    return <div aria-hidden className="flex w-5 shrink-0" />;
  }

  const icon = expanded ? (
    <ChevronDown className="size-4" />
  ) : (
    <ChevronRight className="size-4" />
  );

  if (!interactive) {
    return (
      <div className="flex size-5 shrink-0 items-center justify-center text-drive-text-subtle">
        {icon}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        preserveClosestScrollPosition(event.currentTarget, () => {
          onToggle?.();
        });
      }}
      className={cn(
        "folder-expander-area flex size-5 shrink-0 items-center justify-center rounded",
        "text-drive-text-subtle transition-colors hover:text-drive-text",
      )}
      aria-label={expanded ? "Collapse folder" : "Expand folder"}
    >
      {icon}
    </button>
  );
};

/**
 * The same slot holding a row's checkbox while selecting, in the chevron's
 * place. A folder can still be opened in place from its menu.
 */
export const RailCheckbox = ({ children }: { children: React.ReactNode }) => (
  <div className="checkbox-container flex size-5 shrink-0 items-center justify-center">{children}</div>
);
