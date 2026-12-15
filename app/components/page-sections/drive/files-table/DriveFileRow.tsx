import React, { memo } from "react";
import type { Row } from "@tanstack/react-table";

import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import * as TableModule from "@/components/ui/alt-table";
import { cn } from "@/lib/utils";

import { entryKey } from "../highlightEntry";
import { rowDropClass, useHoverExpand, useMoveRow } from "../move/useMoveDnd";
import ExpandedFolderRows from "./ExpandedFolderRows";
import {
  FILE_TABLE_CELL_CLASS,
  FILE_TABLE_ROW_CLASS,
  FILE_TABLE_ROW_SELECTED_CLASS,
  SELECTION_COLUMN_WIDTH_PX,
} from "./fileTableStyles";
import { preserveClosestScrollPosition } from "./preserveClosestScrollPosition";

type ExpandedFolderRowsProps = React.ComponentProps<typeof ExpandedFolderRows>;

/**
 * Per-render snapshot read by `DriveFileRow` through a ref — the row-level
 * counterpart of `cellCtxRef` (see below). `DriveFileRow` is memoized so
 * unchanged rows skip re-render entirely; event handlers and expanded-row
 * props read the CURRENT values through this ref at call/render time, so a
 * skipped render can never strand a stale closure.
 */
export interface DriveRowCtx {
  localHandleContextMenu: (
    e: React.MouseEvent,
    file: FormattedUserFile,
    previewSiblings?: FormattedUserFile[],
  ) => void;
  handleToggleTopLevelRow: (file: FormattedUserFile) => void;
  /** Cmd/Ctrl-click toggles a row, Shift-click selects up to it. */
  modifierSelect: (file: FormattedUserFile, range: boolean) => void;
  /** A plain click outside selection mode drops a Cmd/Shift selection. */
  clearModifierSelection: () => void;
  /** Open a collapsed folder row (hovered mid-drag). */
  expandFolder: (file: FormattedUserFile) => void;
  createTableItems: ExpandedFolderRowsProps["createTableItems"];
  onSelectFile: ExpandedFolderRowsProps["onSelectFile"];
  onOpenFolder: ExpandedFolderRowsProps["onOpenFolder"];
  accountId: ExpandedFolderRowsProps["accountId"];
  orderedColumnIds: string[];
  sortBy: ExpandedFolderRowsProps["sortBy"];
  sortDir: ExpandedFolderRowsProps["sortDir"];
  cascadeAncestorChain: FormattedUserFile[];
  isItemDeleting: ExpandedFolderRowsProps["isItemDeleting"];
  showUploadedBy: boolean;
  driveOwnerSs58?: string;
  driveOwnerName?: string;
}

interface DriveFileRowProps {
  row: Row<FormattedUserFile>;
  rowState: "success" | "pending" | "error";
  isExpanded: boolean;
  canInlineExpand: boolean;
  syncPath: string | undefined;
  isDeleting: boolean;
  isSelectedRow: boolean;
  canSelectRow: boolean;
  isSelectionMode: boolean;
  columnWidths: Record<string, number>;
  hasAnyFolder: boolean;
  normalizedSubfolderPath: string;
  ctxRef: React.MutableRefObject<DriveRowCtx>;
}

/**
 * Memo equality for `DriveFileRow`. `row` is compared by `row.original`
 * (stable across appends/re-sorts thanks to the table's stable `getRowId`),
 * NOT by the `Row` wrapper, which react-table recreates on every data
 * change — comparing the wrapper would defeat the memo on every appended
 * remote page, which is exactly the "list view re-renders 600 rows per
 * page" freeze this component exists to prevent. Rendering with a stale
 * `Row` wrapper is safe: cells read `row.original` plus `cellCtxRef`, and
 * the column set only changes with `isSelectionMode`, which IS compared.
 */
const driveFileRowPropsEqual = (
  prev: DriveFileRowProps,
  next: DriveFileRowProps,
) => {
  // Expanded rows render `ExpandedFolderRows` from ctx values read at
  // render time — never skip them so those reads stay fresh.
  if (prev.isExpanded || next.isExpanded) return false;
  return (
    prev.row.original === next.row.original &&
    prev.rowState === next.rowState &&
    prev.canInlineExpand === next.canInlineExpand &&
    prev.syncPath === next.syncPath &&
    prev.isDeleting === next.isDeleting &&
    prev.isSelectedRow === next.isSelectedRow &&
    prev.canSelectRow === next.canSelectRow &&
    prev.isSelectionMode === next.isSelectionMode &&
    prev.columnWidths === next.columnWidths &&
    prev.hasAnyFolder === next.hasAnyFolder &&
    prev.normalizedSubfolderPath === next.normalizedSubfolderPath
  );
};

/**
 * One top-level table row (plus its optional inline-expanded children).
 * Extracted and memoized so appending a remote page — or any unrelated
 * container re-render — only mounts the NEW rows instead of re-reconciling
 * every visible row's full subtree (the card view has always had this via
 * `React.memo(FileCard)`, which is why it stayed smooth while list view
 * froze on large folders).
 */
const DriveFileRow = memo(function DriveFileRow({
  row,
  rowState,
  isExpanded,
  canInlineExpand,
  syncPath,
  isDeleting,
  isSelectedRow,
  canSelectRow,
  isSelectionMode,
  columnWidths,
  normalizedSubfolderPath,
  ctxRef,
}: DriveFileRowProps) {
  const rowData = row.original;
  // Annotated copy used by the expanded rows' ancestor chain — keeps the
  // row's parent path on the row object so selection keys are unambiguous.
  const annotatedRow: FormattedUserFile = {
    ...rowData,
    parentRelativePath: rowData.isFolder
      ? normalizedSubfolderPath
      : rowData.parentRelativePath,
  };
  const ctx = ctxRef.current;
  const move = useMoveRow(annotatedRow, normalizedSubfolderPath, { disabled: isDeleting });
  useHoverExpand(
    Boolean(rowData.isFolder) && canInlineExpand && !isExpanded && move.dropState === "valid",
    () => ctxRef.current.expandFolder(rowData),
  );

  return (
    <>
      <TableModule.Tr
        ref={move.setRef}
        {...move.dragProps}
        // "Show in folder" finds the row by this (`highlightEntry.ts`).
        data-drive-entry={entryKey(rowData)}
        rowHover={!isDeleting}
        transparent
        className={cn(
          FILE_TABLE_ROW_CLASS,
          rowState === "pending" && "animate-pulse",
          rowState === "error" && "bg-red-200/20",
          isDeleting && "opacity-50 cursor-not-allowed pointer-events-none",
          isSelectionMode && canSelectRow && "cursor-pointer",
          // A Cmd/Shift selection highlights the same way, without the mode.
          isSelectedRow && canSelectRow && FILE_TABLE_ROW_SELECTED_CLASS,
          isSelectionMode &&
            !isSelectedRow &&
            canSelectRow &&
            "hover:bg-primary-60/8",
          isSelectionMode && !canSelectRow && "opacity-50 cursor-not-allowed",
          move.isDragging && "opacity-50",
          rowDropClass(move.dropState, move.groupRole),
        )}
        onContextMenu={(e) => {
          if (isDeleting) return;
          ctxRef.current.localHandleContextMenu(e, rowData);
        }}
        onClickCapture={(e) => {
          if (isDeleting || isSelectionMode) return;
          const target = e.target as HTMLElement;
          if (target.closest(".action-menu-area")) return;
          if (e.metaKey || e.ctrlKey || e.shiftKey) {
            // Captured before the name cell sees it, so a modified click
            // selects instead of opening the file or folder.
            e.preventDefault();
            e.stopPropagation();
            if (canSelectRow) ctxRef.current.modifierSelect(rowData, e.shiftKey);
            return;
          }
          ctxRef.current.clearModifierSelection();
        }}
        onClick={(e) => {
          if (isDeleting) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          // Don't handle clicks if it's on the action menu area or checkbox area
          const target = e.target as HTMLElement;
          if (
            target.closest(".action-menu-area") ||
            target.closest('[role="checkbox"]') ||
            target.closest(".checkbox-container") ||
            target.closest(".folder-expander-area")
          ) {
            return;
          }

          if (isSelectionMode && canSelectRow) {
            e.preventDefault();
            e.stopPropagation();
            preserveClosestScrollPosition(target, () => {
              ctxRef.current.handleToggleTopLevelRow(rowData);
            });
          }
        }}
      >
        {row.getVisibleCells().map((cell) => {
          const isSelectionCell = cell.column.id === "selection";
          return (
            <TableModule.Td
              className={cn(
                // Cell base is `text-sm` so the file NAME (which inherits
                // it) reads as first-class data; the metadata columns
                // (size/date/type) override back to `text-xs` to stay
                // visually secondary.
                FILE_TABLE_CELL_CLASS,
                cell.column.id === "actions" && "p-0",
                cell.column.id === "name" && "p-0 relative",
                cell.column.id === "arionHash" && "p-0",
              )}
              key={cell.id}
              cell={cell}
              columnWidth={
                isSelectionCell ? undefined : columnWidths[cell.column.id]
              }
              style={
                isSelectionCell
                  ? {
                      width: SELECTION_COLUMN_WIDTH_PX,
                      minWidth: SELECTION_COLUMN_WIDTH_PX,
                      maxWidth: SELECTION_COLUMN_WIDTH_PX,
                    }
                  : undefined
              }
            />
          );
        })}
      </TableModule.Tr>

      {rowData.isFolder && isExpanded && canInlineExpand && (
        <ExpandedFolderRows
          folder={rowData}
          accountId={ctx.accountId}
          syncPath={syncPath}
          label={rowData.label}
          baseSubfolderPath={normalizedSubfolderPath}
          orderedColumnIds={ctx.orderedColumnIds}
          createTableItems={ctx.createTableItems}
          onSelectFile={ctx.onSelectFile}
          onRowContextMenu={ctx.localHandleContextMenu}
          onOpenFolder={ctx.onOpenFolder}
          sortBy={ctx.sortBy}
          sortDir={ctx.sortDir}
          ancestorChain={
            isSelectedRow
              ? [...ctx.cascadeAncestorChain, annotatedRow]
              : ctx.cascadeAncestorChain
          }
          isItemDeleting={ctx.isItemDeleting}
          showUploadedBy={ctx.showUploadedBy}
          driveOwnerSs58={ctx.driveOwnerSs58}
          driveOwnerName={ctx.driveOwnerName}
        />
      )}
    </>
  );
}, driveFileRowPropsEqual);

export default DriveFileRow;
