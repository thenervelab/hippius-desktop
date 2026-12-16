"use client";

import React from "react";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { selectionKey } from "@/app/contexts/fileSelectionLogic";
import { useSelectableRow, type RowEntry } from "@/app/lib/selection/RowSelection";
import { cn } from "@/lib/utils";
import { rowDropClass, useMoveRow } from "./useMoveDnd";

/** A card wrapper that can be dragged and dropped on, like a table row. */
export default function MoveCard({
  file,
  currentFolder,
  select,
  selected = false,
  className,
  children,
  ...rest
}: React.HTMLAttributes<HTMLDivElement> & {
  file: FormattedUserFile;
  currentFolder: string;
  /** What a click, a double click and the keys do (`useSelectableRow`). */
  select: RowEntry;
  selected?: boolean;
}) {
  const selectProps = useSelectableRow(selectionKey(select.file), select);
  const move = useMoveRow(file, currentFolder);
  return (
    <div
      ref={move.setRef}
      {...rest}
      tabIndex={-1}
      {...move.dragProps}
      {...selectProps}
      // A card holds links and buttons, so it cannot be an option in a list
      // box: its name says that it is picked.
      role="group"
      aria-label={selected ? `${file.name}, selected` : file.name}
      className={cn(
        className,
        "rounded-[10px] outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/60",
        move.isDragging && "opacity-50",
        rowDropClass(move.dropState, move.groupRole),
      )}
    >
      {children}
    </div>
  );
}
