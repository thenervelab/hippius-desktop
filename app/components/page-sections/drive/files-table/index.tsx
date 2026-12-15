import React, {
  FC,
  useState,
  useMemo,
  useEffect,
  useCallback,
  memo,
  useRef,
} from "react";
import {
  getCoreRowModel,
  useReactTable,
  getSortedRowModel,
  SortingState,
} from "@tanstack/react-table";
import { useSetAtom } from "jotai";
import { useRouter } from "next/navigation";

import { FileViewSharedState } from "@/app/components/page-sections/drive/shared/FileViewUtils";
import { useFileSelection } from "@/app/contexts/FileSelectionContext";
import { fileDetailsPanelAtom } from "@/app/lib/global-atoms/fileDetailsAtoms";
import { useLoadMoreSentinel } from "@/app/lib/hooks/use-load-more-sentinel";
import { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { isSelectableRow } from "@/app/lib/utils/selectableRow";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import { generateFolderUrl } from "@/app/utils/folderUrlUtils";
import { useUrlParams } from "@/app/utils/hooks/useUrlParams";
import * as TableModule from "@/components/ui/alt-table";
import { cn } from "@/lib/utils";

import { pageFolderHref, useDriveRoute } from "../driveRoute";
import SelectionActionBar from "../SelectionActionBar";
import DriveFileRow, { type DriveRowCtx } from "./DriveFileRow";
import { FolderRowsSkeleton } from "./FilesTableSkeleton";
import {
  FILE_TABLE_HEADER_CELL_CLASS,
  SELECTION_COLUMN_WIDTH_PX,
} from "./fileTableStyles";
import { canExpandFolderRow } from "./folderExpansion";
import { useColumnWidths } from "./useColumnWidths";
import { useEnrichedFiles } from "./useEnrichedFiles";
import { useExpandedFolders } from "./useExpandedFolders";
import { useFilesTableColumns } from "./useFilesTableColumns";
import { useRowDeletion } from "./useRowDeletion";
import { useRowMenu } from "./useRowMenu";
import { useTopLevelSelection } from "./useTopLevelSelection";

const TIME_BEFORE_ERR = 30 * 60 * 1000;

interface FilesTableProps {
  files: FormattedUserFile[];
  allFiles: FormattedUserFile[];
  /**
   * Where the rendered window starts inside the SORTED list.
   *
   * The table sorts `allFiles` whole so the order is globally correct, then
   * renders a window of it. Under reveal-on-scroll that window always began
   * at 0 and only its length grew, so the length alone described it. Paging
   * moves the window instead of growing it, and a start of 0 there renders
   * page one's rows on every page.
   */
  windowStart?: number;
  /**
   * Receives `allFiles` and the level in the order this table sorts it, so
   * "Show in folder" can page to a file: the comparators live here, and a
   * page is a window of THIS order. Passed only while such a request waits.
   */
  onSortedLevel?: (source: readonly FormattedUserFile[], rows: readonly FormattedUserFile[]) => void;
  isRecentFiles?: boolean;
  sharedState?: FileViewSharedState;
  handleFileDownload: (
    file: FormattedUserFile,
    polkadotAddress: string,
  ) => void;
  hasMore: boolean;
  loadMore: () => void;
  /** A remote server page is on the wire — appends skeleton rows inside the
   *  table body so the placeholders share the real colgroup (columns,
   *  striping and the chevron gutter line up by construction). */
  isLoadingMore?: boolean;
  drivePathsByLabel?: Record<string, string>;
  currentSubfolderPath?: string | null;
  searchTerm?: string;
  activeFilterCount?: number;
  /**
   * Sorting, lifted out when the level is paged.
   *
   * A sort has to reach the request, not just the rows in hand: on a remote
   * level the page IS the request's answer, so sorting locally can only
   * reorder the fifteen rows already fetched. The container owns the state so
   * it can put it in the browse query and send the reader back to page one.
   * Left uncontrolled, the table keeps its own state exactly as before.
   */
  sorting?: SortingState;
  onSortingChange?: (next: SortingState) => void;
  /**
   * The rows arrived in their final order and must not be re-sorted here.
   *
   * The server sorts the whole folder before paging, so a second sort over
   * one page is at best a no-op and at worst disagrees with it — the client
   * comparator and the server's are not the same function.
   */
  serverSorted?: boolean;
  /**
   * Show the Added by column. Only meaningful in a shared drive: in a drive
   * you own alone every row names you, so the column is pure width. Matches
   * the console's `showUploadedBy` and desktop's Added by filter visibility.
   */
  showUploadedBy?: boolean;
  /** The drive's owner ss58, for UploaderCell's You/Owner/Not-recorded cases. */
  driveOwnerSs58?: string;
  /** The drive owner's display name when known. */
  driveOwnerName?: string;
}

const FilesTable: FC<FilesTableProps> = memo(
  ({
    files,
    allFiles,
    windowStart = 0,
    onSortedLevel,
    isRecentFiles = false,
    sharedState,
    handleFileDownload,
    hasMore,
    loadMore,
    isLoadingMore = false,
    drivePathsByLabel,
    currentSubfolderPath,
    searchTerm,
    activeFilterCount,
    sorting: controlledSorting,
    onSortingChange,
    serverSorted = false,
    showUploadedBy = false,
    driveOwnerSs58,
    driveOwnerName,
  }) => {
    const { polkadotAddress } = useWalletAuth();
    const drivePaths = useMemo(
      () => drivePathsByLabel ?? {},
      [drivePathsByLabel],
    );
    const normalizedSubfolderPath = useMemo(() => {
      if (!currentSubfolderPath) return "";
      return currentSubfolderPath.replace(/^\/+|\/+$/g, "");
    }, [currentSubfolderPath]);

    const enableFolderExpander = !isRecentFiles;
    const enrichedAllFiles = useEnrichedFiles(allFiles);

    // Reserve the leading chevron slot only when the visible rows include
    // at least one folder; pure-file views (or empty sync folders) skip
    // the slot so file names sit flush against the cell edge and the
    // "Name" header lines up with them.
    const hasAnyFolder = useMemo(
      () => enrichedAllFiles.some((file) => file.isFolder),
      [enrichedAllFiles],
    );

    // Sentinel ref for infinite scroll — enter-transition-gated (see the hook).
    const sentinelRef = useRef<HTMLDivElement>(null);
    useLoadMoreSentinel(sentinelRef, hasMore, loadMore);

    const { expandedFolders, getFolderKey, toggleFolderExpanded, expandFolder } =
      useExpandedFolders({
        allFiles,
        normalizedSubfolderPath,
        searchTerm,
        activeFilterCount,
        isRecentFiles,
      });

    const [uncontrolledSorting, setUncontrolledSorting] =
      useState<SortingState>([]);
    const sorting = controlledSorting ?? uncontrolledSorting;
    const sortBy = useMemo<
      "name" | "size" | "date_uploaded" | undefined
    >(() => {
      const activeSort = sorting[0];
      if (!activeSort) return undefined;
      if (activeSort.id === "name") return "name";
      if (activeSort.id === "size") return "size";
      if (activeSort.id === "date_uploaded") return "date_uploaded";
      return undefined;
    }, [sorting]);
    const sortDir = useMemo<"asc" | "desc" | undefined>(() => {
      const activeSort = sorting[0];
      if (!activeSort) return undefined;
      return activeSort.desc ? "desc" : "asc";
    }, [sorting]);
    const { getParam } = useUrlParams();
    const driveRoute = useDriveRoute();
    const drivePagePath = driveRoute.basePath;
    const router = useRouter();
    const { isSelectionMode, selectedFiles } = useFileSelection();

    const {
      isDeleting,
      isItemDeleting,
      deleteMenuLabelFor,
      handleDeleteFile,
      handleDeleteSelectedFiles,
    } = useRowDeletion(normalizedSubfolderPath);

    // Defensive fallback: if no sharedState was passed, dispatch directly to
    // the global file-details atom so the inline panel still opens.
    const setFileDetailsAtom = useSetAtom(fileDetailsPanelAtom);

    const { setSelectedFile, handleShowFileDetails, handleContextMenu } =
      sharedState || {};

    const localHandleShowFileDetails = useCallback(
      (file: FormattedUserFile) => {
        if (handleShowFileDetails) {
          handleShowFileDetails(file);
        } else {
          setFileDetailsAtom(file);
        }
      },
      [handleShowFileDetails, setFileDetailsAtom],
    );

    const localHandleContextMenu = useCallback(
      (
        e: React.MouseEvent,
        file: FormattedUserFile,
        previewSiblings?: FormattedUserFile[],
      ) => {
        if (handleContextMenu) {
          handleContextMenu(e, file, previewSiblings ?? null);
        }
      },
      [handleContextMenu],
    );

    // Memoize handler functions to maintain stable references
    const handleDownload = useCallback(
      (file: FormattedUserFile) => {
        handleFileDownload(file, polkadotAddress ?? "");
      },
      [handleFileDownload, polkadotAddress],
    );

    // `previewSiblings` is set when the file was opened from an
    // inline-expanded folder: it's that folder's rows, which the viewer
    // uses for its thumbnail rail and prev/next instead of the page's
    // top-level list. Top-level rows omit it (page-list fallback).
    const handleSetSelectedFile = useCallback(
      (file: FormattedUserFile, previewSiblings?: FormattedUserFile[]) => {
        setSelectedFile?.(file, previewSiblings ?? null);
      },
      [setSelectedFile],
    );

    const createTableItems = useRowMenu({
      files,
      allFiles,
      normalizedSubfolderPath,
      polkadotAddress,
      handleDownload,
      handleSetSelectedFile,
      localHandleShowFileDetails,
      handleDeleteFile,
      deleteMenuLabelFor,
      isItemDeleting,
    });

    const columns = useFilesTableColumns({
      isSelectionMode,
      showUploadedBy,
      cellCtx: {
        files,
        getFolderKey,
        expandedFolders,
        drivePaths,
        enableFolderExpander,
        toggleFolderExpanded,
        hasAnyFolder,
        handleSetSelectedFile,
        createTableItems,
        sessionSs58: polkadotAddress ?? undefined,
        driveOwnerSs58,
        driveOwnerName,
      },
    });

    const { columnWidths, justResized, handleResizeStart } = useColumnWidths({
      isRecentFiles,
      showUploadedBy,
      isSelectionMode,
    });

    const sortingRef = useRef(sorting);
    sortingRef.current = sorting;
    const handleSortingChange = useCallback(
      (
        updaterOrValue: SortingState | ((old: SortingState) => SortingState),
      ) => {
        if (onSortingChange) {
          // TanStack passes an updater; a controlled parent wants the value.
          // Resolving against a ref rather than `sorting` keeps this callback
          // stable, which the memoised rows depend on.
          const next =
            typeof updaterOrValue === "function"
              ? updaterOrValue(sortingRef.current)
              : updaterOrValue;
          onSortingChange(next);
          return;
        }
        setUncontrolledSorting(updaterOrValue);
      },
      [onSortingChange],
    );

    const tableConfig = useMemo(
      () => ({
        columns,
        data: enrichedAllFiles || [],
        state: {
          sorting,
        },
        onSortingChange: handleSortingChange,
        getCoreRowModel: getCoreRowModel(),
        getSortedRowModel: getSortedRowModel(),
        manualSorting: serverSorted,
        enableRowSelection: false,
        enableMultiRowSelection: false,
        enableSubRowSelection: false,
        // Enable column resizing
        enableColumnResizing: true,
        enableExpanding: false,
        enableGrouping: false,
        // Row identity must be stable across re-orderings (sort, filter,
        // sync re-enrichment). Including the array index would change the
        // ID whenever rows reorder, which causes TanStack to drop per-row
        // state (selection, sort cursor) and triggers DOM unmount/remount
        // of cells — same anti-flicker rationale documented for
        // SyncStatusDialog in CLAUDE.md. `label::actualFileName` is the
        // canonical unique key (sync_paths enforces UNIQUE relative paths
        // per drive, so label + path is globally unique); arionHash is
        // unsuitable on its own because it's "pending"/empty for
        // not-yet-uploaded rows AND identical files synced to two drives
        // share the same hash. (The recent-files feed is deduped on this same
        // key in mergeUploadFeed, so two rows here can never share it; the
        // un-deduped /search_files lists key on fileId instead.)
        getRowId: (row: FormattedUserFile) =>
          `${row.label ?? ""}::${row.actualFileName ?? row.name}`,
      }),
      [columns, enrichedAllFiles, sorting, handleSortingChange, serverSorted],
    );

    const table = useReactTable(tableConfig);

    // useReactTable returns a stable `table` reference across renders, so
    // `[table, ...]` deps alone never re-fire when sorting state changes.
    // We MUST include `sorting` so getRowModel() (which yields freshly
    // sorted rows) is re-read on every sort toggle, and so getHeaderGroups()
    // is re-read so each Th picks up the new getIsSorted() value (sort
    // chevron + active style). `enrichedAllFiles` keeps the rows in sync
    // when the data source changes (folder tab switch, sync re-enrichment).
    // Sorting runs over the FULL list (data: enrichedAllFiles) so the order
    // is globally correct, and a WINDOW of that sorted order is rendered:
    // `windowStart` says where it begins and `files.length` how long it is.
    // Without the cap the table painted every fetched row, the remote
    // prefetch buffer included, so the DOM and every per-append
    // reconciliation grew with the whole fetched list rather than with what
    // is on screen. The start matters as much as the length once the window
    // is a page: sorting the level and then always rendering its first page
    // is what made sorting look broken from page two onwards.
    useEffect(() => {
      if (!onSortedLevel) return;
      onSortedLevel(
        allFiles,
        table.getRowModel().rows.map((row) => row.original),
      );
    }, [onSortedLevel, allFiles, table, enrichedAllFiles, sorting]);

    const visibleRows = useMemo(() => {
      return table
        .getRowModel()
        .rows.slice(windowStart, windowStart + files.length);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [table, enrichedAllFiles, sorting, files.length, windowStart]);

    const headerRows = useMemo(
      () =>
        table.getHeaderGroups().map((headerGroup) => (
          <TableModule.Tr
            key={headerGroup.id}
            draggable={false}
            className="border-b-grey-dark-100"
          >
            {headerGroup.headers.map((header) => {
              const isSelectionHeader = header.id === "selection";
              return (
                <TableModule.Th
                  key={header.id}
                  header={header}
                  align={isSelectionHeader ? "center" : "left"}
                  columnWidth={
                    isSelectionHeader ? undefined : columnWidths[header.id]
                  }
                  onResizeStart={handleResizeStart}
                  preventSort={justResized}
                  disableUppercase
                  disableResize={isSelectionHeader}
                  style={
                    isSelectionHeader
                      ? {
                          width: SELECTION_COLUMN_WIDTH_PX,
                          minWidth: SELECTION_COLUMN_WIDTH_PX,
                          maxWidth: SELECTION_COLUMN_WIDTH_PX,
                        }
                      : undefined
                  }
                  className={cn(
                    FILE_TABLE_HEADER_CELL_CLASS,
                    // When the chevron slot is reserved in body rows, indent
                    // the "Name" header by the same amount (slot 20px + gap 8px)
                    // so the label visually lines up with the file names below.
                    header.id === "name" && hasAnyFolder && "pl-9",
                  )}
                />
              );
            })}
          </TableModule.Tr>
        )),
      [
        table,
        columnWidths,
        handleResizeStart,
        justResized,
        sorting,
        hasAnyFolder,
      ],
    );

    // Canonical column order shared by the outer table's <colgroup> and
    // by ExpandedFolderRows so child <tr>s render with the same leading
    // rail cells as the header. Because child rows are rendered as flat
    // siblings of parent rows in the same <tbody> (no nested <table>),
    // every row inherits the colgroup directly and column borders line
    // up exactly regardless of nesting depth or resize state.
    const orderedColumnIds = useMemo(() => {
      const baseOrder = [
        "selection",
        "name",
        "size",
        "added_by",
        "date_uploaded",
        "type",
        "actions",
      ];
      return baseOrder.filter((id) => columnWidths[id] !== undefined);
    }, [columnWidths]);

    const tableColgroup = useMemo(
      () => (
        <colgroup>
          {orderedColumnIds.map((id) => (
            <col
              key={id}
              style={{
                width:
                  id === "selection"
                    ? `${SELECTION_COLUMN_WIDTH_PX}px`
                    : `${columnWidths[id]}%`,
              }}
            />
          ))}
        </colgroup>
      ),
      [orderedColumnIds, columnWidths],
    );

    const {
      isVisuallySelected,
      cascadeAncestorChain,
      handleToggleTopLevelRow,
      modifierSelect,
      clearModifierSelection,
    } = useTopLevelSelection({ normalizedSubfolderPath, visibleRows });

    // Latest-render snapshot for `DriveFileRow` (see the component's docs).
    // Reassigned every render, mirroring `cellCtxRef`.
    const rowCtx: DriveRowCtx = {
      localHandleContextMenu,
      handleToggleTopLevelRow,
      modifierSelect,
      clearModifierSelection,
      expandFolder,
      createTableItems,
      onSelectFile: handleSetSelectedFile,
      onOpenFolder: (childFile, parentPath) => {
        const url =
          pageFolderHref(driveRoute, childFile, parentPath) ??
          generateFolderUrl(childFile, getParam, parentPath, drivePagePath).url;
        router.push(url);
      },
      accountId: polkadotAddress,
      orderedColumnIds,
      sortBy,
      sortDir,
      cascadeAncestorChain,
      isItemDeleting,
      showUploadedBy,
      driveOwnerSs58,
      driveOwnerName,
    };
    const rowCtxRef = useRef<DriveRowCtx>(rowCtx);
    rowCtxRef.current = rowCtx;

    const tableBody = useMemo(
      () =>
        visibleRows?.map((row) => {
          const rowData = row.original;
          let rowState: "success" | "pending" | "error" = "success";

          if (rowData.tempData) {
            rowState = "pending";
            if (Date.now() - rowData.tempData.uploadTime > TIME_BEFORE_ERR) {
              rowState = "error";
            }
          }

          const rowKey = rowData.isFolder
            ? getFolderKey(rowData)
            : `${rowData.label ?? ""}::${rowData.actualFileName ?? rowData.name}`;
          const isExpanded = Boolean(expandedFolders[rowKey]);
          const syncPath = rowData.label
            ? drivePaths[rowData.label]
            : undefined;
          // Same predicate the chevron uses — the control and what it
          // reveals must agree, or one renders without the other.
          const canInlineExpand = canExpandFolderRow({
            enableFolderExpander,
            isFolder: Boolean(rowData.isFolder),
            source: rowData.source,
            label: rowData.label,
            syncPath,
          });
          // Annotated copy used everywhere selection/cascade keys are
          // looked up — keeps the row's parent path on the row object
          // so context helpers can build keys without re-deriving it.
          const annotatedRow: FormattedUserFile = {
            ...rowData,
            parentRelativePath: rowData.isFolder
              ? normalizedSubfolderPath
              : rowData.parentRelativePath,
          };
          const isDeleting = isItemDeleting(rowData, normalizedSubfolderPath);
          const isSelectedRow = isVisuallySelected(
            annotatedRow,
            cascadeAncestorChain,
          );
          // A whole drive's row (Starred) is never selected: see `isSelectableRow`.
          const canSelectRow = isSelectableRow(rowData) && !isDeleting;

          return (
            <DriveFileRow
              key={`${row.id}-${rowState}`}
              row={row}
              rowState={rowState}
              isExpanded={isExpanded}
              canInlineExpand={canInlineExpand}
              syncPath={syncPath}
              isDeleting={isDeleting}
              isSelectedRow={isSelectedRow}
              canSelectRow={canSelectRow}
              isSelectionMode={isSelectionMode}
              columnWidths={columnWidths}
              hasAnyFolder={hasAnyFolder}
              normalizedSubfolderPath={normalizedSubfolderPath}
              ctxRef={rowCtxRef}
            />
          );
        }),
      [
        visibleRows,
        isSelectionMode,
        columnWidths,
        expandedFolders,
        getFolderKey,
        drivePaths,
        enableFolderExpander,
        normalizedSubfolderPath,
        hasAnyFolder,
        cascadeAncestorChain,
        isVisuallySelected,
        isItemDeleting,
      ],
    );

    // The inline FileDetailsPanel is mounted at the FilesPage level and
    // reads from the global atom — no local dialog mount needed here.
    const dialogComponent = null;

    return (
      <div className="flex flex-col gap-y-8 relative">
        <div className="w-full relative">
          <TableModule.TableWrapper
            className={cn(
              "duration-300 delay-300 bg-white border-grey-dark-100 rounded-[8px] dark:bg-black-600 dark:border-black-300",
              // Drive (non-recent) view: table sits flush inside the inner
              // white card from DriveHeader, so its own rounded corners and
              // outer border would compete visually with the card. Strip both.
              // Recent Files keeps the standalone card look.
              !isRecentFiles && "rounded-none border-0 bg-transparent",
            )}
          >
            <TableModule.Table
              className="w-full table-fixed border-collapse"
              style={{ borderSpacing: 0 }}
            >
              {tableColgroup}
              <TableModule.THead
                className={cn(!isRecentFiles ? "!bg-transparent" : "")}
              >
                {headerRows}
              </TableModule.THead>
              <TableModule.TBody>
                {tableBody}
                {/* Placeholder rows while the next remote page is on the
                    wire. Rendered INSIDE the tbody so they inherit the
                    colgroup: widths, striping (nth-child continues from the
                    real rows) and the chevron gutter all line up. */}
                {isLoadingMore && (
                  <FolderRowsSkeleton
                    rows={3}
                    orderedColumnIds={orderedColumnIds}
                    nameIndentPx={hasAnyFolder ? 36 : 8}
                  />
                )}
              </TableModule.TBody>
            </TableModule.Table>
          </TableModule.TableWrapper>
          {/* Sentinel element for infinite scroll */}
          <div ref={sentinelRef} className="h-1 -mt-1" />
        </div>

        {/* Selection action bar positioned above pagination */}
        {(isSelectionMode || selectedFiles.length > 0) && (
          <SelectionActionBar
            onDelete={handleDeleteSelectedFiles}
            isDeleting={isDeleting}
            basePath={normalizedSubfolderPath}
          />
        )}

        {dialogComponent}
      </div>
    );
  },
);

FilesTable.displayName = "FilesTable";

export default FilesTable;
