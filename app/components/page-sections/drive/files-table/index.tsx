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
  createColumnHelper,
  getCoreRowModel,
  useReactTable,
  getSortedRowModel,
  SortingState,
  Row,
} from "@tanstack/react-table";
import { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { actionableSyncFilesAtom } from "@/lib/hooks/useSyncSnapshot";
import * as TableModule from "@/components/ui/alt-table";
import { formatBytesFromBigInt } from "@/lib/utils/formatBytes";
import { isKnownEmptyFolder } from "@/lib/utils/emptyFolder";
import { omitsBilledSize } from "@/lib/utils/syncStatusDisplay";
import { getFilePartsFromFileName } from "@/lib/utils/getFilePartsFromFileName";
import { Button } from "@/components/ui/button";
import {
  ChevronDown,
  ChevronRight,
  Download,
  Link2,
  MoreVertical,
  Folder,
  FolderOpen,
  MonitorDown,
  Pencil,
  PenLine,
  FolderInput,
  Users,
} from "lucide-react";
import { useAtomValue, useSetAtom } from "jotai";
import {
  shareDialogAtom,
  shareDriveModalAtom,
  driveTrashEnabledAtom,
  folderShareFeatureEnabledAtom,
  memberFolderSharesEnabledAtom,
  shareFeatureEnabledAtom,
  shareModalFileAtom,
} from "@/app/lib/global-atoms/sharesAtoms";
import { renameModalFileAtom } from "@/app/lib/global-atoms/renameAtoms";
import {
  canRenameFile,
  RENAME_DISABLED_TOOLTIP,
} from "@/app/lib/utils/renameGating";
import { isCloudOnlyRow } from "@/app/lib/utils/cloudOnly";
import { arionContentHash, fileTrackerUrl } from "@/lib/utils/arionContentHash";
import {
  canShareFolder,
  offersShareAction,
  offersWriteAction,
  isMemberDriveLabel,
  FOLDER_SHARE_DISABLED_TOOLTIP,
  shareTargetFor,
} from "@/app/lib/utils/folderShareGating";
import {
  canShareFolderGrant,
  folderGrantPathPrefix,
  FOLDER_GRANT_DISABLED_TOOLTIP,
} from "@/app/lib/utils/folderGrantGating";
import {
  useManageableMemberDriveLabels,
  useMemberDriveLabels,
  useWritableMemberDriveLabels,
  useFolderShareInviteOffered,
} from "@/app/lib/hooks/useSharedDriveRoles";
import { useOwnedFolderSharing } from "@/app/lib/hooks/useOwnedFolderSharing";
import { folderSharingKey } from "@/app/lib/shared-drives/folderRowSharing";
import { FOLDER_ROLES_ENABLED, SHARED_DRIVES_ENABLED } from "@/app/lib/featureFlags";
import { cn } from "@/lib/utils";
import NameCell from "./NameCell";
import { FolderRowsSkeleton } from "./FilesTableSkeleton";
import { useLoadMoreSentinel } from "@/app/lib/hooks/use-load-more-sentinel";
import SelectionActionBar from "../SelectionActionBar";
import { SelectionColumn, SelectionHeaderColumn } from "../SelectionColumn";
import TableActionMenu, {
  type ActionItem,
} from "@/app/components/ui/alt-table/TableActionMenu";
import {
  getFileTypeFromExtension,
  getFileTypeDisplayLabel,
} from "@/lib/utils/getTileTypeFromExtension";
import { PreviewTrigger } from "@/app/components/page-sections/drive/file-preview";
import { isPreviewableFileName } from "@/app/lib/utils/filePreviewType";
import { sharesPageHref } from "@/app/lib/utils/sharesPageLink";
import { Icons } from "@/app/components/ui";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import { FileViewSharedState } from "@/app/components/page-sections/drive/shared/FileViewUtils";
import { fileDetailsPanelAtom } from "@/app/lib/global-atoms/fileDetailsAtoms";
import { useUrlParams } from "@/app/utils/hooks/useUrlParams";
import { useRouter } from "next/navigation";
import { generateFolderUrl } from "@/app/utils/folderUrlUtils";
import { pageFolderHref, useDriveRoute } from "@/app/components/page-sections/drive/driveRoute";
import { isSelectableRow } from "@/app/lib/utils/selectableRow";
import { FormattedTimestamp } from "@/app/components/ui";
import { useFileSelection, selectionKey } from "@/app/contexts/FileSelectionContext";
import { useDriveMove } from "../move/DriveMoveProvider";
import { rowDropClass, useHoverExpand, useMoveRow } from "../move/useMoveDnd";
import { rangeBetween } from "@/app/lib/drive-move/moveLogic";
import { MOVE_DISABLED_TOOLTIP } from "@/app/lib/utils/renameGating";
import { FolderSymlink, SquareCheck } from "lucide-react";
import { rowLabels, useStars } from "@/app/lib/starred/useStars";
import { canStar } from "@/app/lib/starred/starState";
import { starMenuItem, withStarItem } from "@/app/lib/starred/starMenu";
import { useFolderAggregateSelection } from "@/app/lib/hooks/use-folder-aggregate-selection";
import useDeleteFile from "@/app/lib/hooks/use-delete-file";
import { SELECT_LABEL, TrashRequestRunner, offersDeleteOnRow, offersSelectOnRow, useDeleteMenuAction, type DeleteMode } from "@/app/lib/trash/deleteMode";
import { openUrl } from "@tauri-apps/plugin-opener";
import { revealFile } from "@/lib/utils/revealFile";
import { saveFileToDesktop } from "@/lib/utils/saveFileToDesktop";
import { fileManagerLabel } from "@/lib/utils/isMacPlatform";
import { tauriErrorMessage } from "@/lib/utils/dispatchTauriError";
import { macosNameCmp } from "@/lib/utils/fileSort";
import ExpandedFolderRows from "./ExpandedFolderRows";
import { canExpandFolderRow } from "./folderExpansion";
import { NameCellExpander } from "./FolderRail";
import { preserveClosestScrollPosition } from "./preserveClosestScrollPosition";
import UploaderCell from "./UploaderCell";

import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { failedRowMenuItem } from "./failedRowMenu";
import { resolveRowRelativePath } from "@/app/lib/utils/rowRelativePath";
import { offersImageEditor } from "@/app/lib/capture/editor/driveEntry";
import { useCaptureAvailability } from "@/app/lib/capture/useCaptureAvailability";
import { openFileInEditor } from "@/app/lib/tauri/captureEditor";
import { entryKey } from "../highlightEntry";
import { useFileInsightsItem } from "../useCaptureInsightsItem";
import { useCopyLinkItem } from "../useCopyExistingLink";
import { linkPathFor } from "../existingLink";

const TIME_BEFORE_ERR = 30 * 60 * 1000;
const columnHelper = createColumnHelper<FormattedUserFile>();

/**
 * Identity key for an item currently mid-deletion. Files carry their
 * full sync-root-relative path in `actualFileName`, but folder rows only
 * carry the basename, so the `parentPath` context must be supplied by
 * the caller (e.g. `normalizedSubfolderPath` for top-level rows,
 * `folderRelativePath` for nested rows).
 */
const getDeletionItemKey = (
  file: FormattedUserFile,
  parentPath: string,
): string => {
  const name = file.actualFileName ?? file.name;
  if (file.isFolder) {
    const fullPath = parentPath ? `${parentPath}/${name}` : name;
    return `folder:${file.label ?? ""}::${fullPath}`;
  }
  return `file:${file.label ?? ""}::${name}`;
};

// Fixed pixel width for the selection (checkbox) column. The other columns
// remain percentage-based; under `table-layout: fixed` the browser reserves
// these 40px for the checkbox and distributes the remainder proportionally.
const SELECTION_COLUMN_WIDTH_PX = 40;

// Default widths when NOT in selection mode (no selection column)
const DEFAULT_COLUMN_WIDTHS_NO_SELECTION = {
  name: 58,
  size: 12,
  date_uploaded: 15,
  type: 10,
  actions: 5,
};

/** Shared-drive listing: carve room for Added by between Size and Date.
 *  `added_by` ~18% ≈ console's `w-40` (10rem) so You/Owner/names and a
 *  middle-truncated ss58 aren't cramped; header "Added by" stays fully visible. */
const DEFAULT_COLUMN_WIDTHS_WITH_UPLOADER = {
  name: 42,
  size: 11,
  added_by: 18,
  date_uploaded: 14,
  type: 10,
  actions: 5,
};

const MIN_COLUMN_WIDTHS = {
  selection: 10,
  name: 23,
  size: 10,
  added_by: 14,
  date_uploaded: 14,
  type: 10,
  actions: 5,
};

const normalizeBaseColumnWidths = (
  value: Record<string, number>,
  showUploadedBy: boolean,
) => {
  const defaults = showUploadedBy
    ? DEFAULT_COLUMN_WIDTHS_WITH_UPLOADER
    : DEFAULT_COLUMN_WIDTHS_NO_SELECTION;
  const merged = {
    ...defaults,
    ...value,
  };
  delete (merged as Record<string, number | undefined>).selection;
  // Drop the legacy `folder` column from stored widths so users who already
  // had the column persisted in localStorage don't keep its slice after it's
  // been collapsed into the Name column.
  delete (merged as Record<string, number | undefined>).folder;
  if (!showUploadedBy) {
    delete (merged as Record<string, number | undefined>).added_by;
  }
  // Strip keys that are not part of this mode's defaults (e.g. a stored
  // Added by width when browsing an own drive).
  for (const key of Object.keys(merged)) {
    if (!(key in defaults)) {
      delete (merged as Record<string, number | undefined>)[key];
    }
  }
  const total = Object.values(merged).reduce((sum, width) => sum + width, 0);
  if (total <= 0) {
    return { ...defaults };
  }
  if (Math.abs(total - 100) < 0.5) {
    return merged;
  }
  const scale = 100 / total;
  return Object.fromEntries(
    Object.entries(merged).map(([key, width]) => [key, width * scale]),
  ) as Record<string, number>;
};

// Store the "base" column widths (without selection column) to preserve user preferences
const getStoredBaseColumnWidths = (
  isRecentFiles: boolean,
  showUploadedBy: boolean,
) => {
  const defaults = showUploadedBy
    ? DEFAULT_COLUMN_WIDTHS_WITH_UPLOADER
    : DEFAULT_COLUMN_WIDTHS_NO_SELECTION;
  if (typeof window === "undefined") return { ...defaults };
  try {
    // v3: wider Added by default (was 14% in v2 — too narrow for ss58).
    const key = `filesTable_baseColumnWidths_v3_${isRecentFiles ? "recent" : "main"}`;
    const stored = localStorage.getItem(key);
    if (stored) {
      return normalizeBaseColumnWidths(JSON.parse(stored), showUploadedBy);
    }
    return { ...defaults };
  } catch {
    return { ...defaults };
  }
};

const saveBaseColumnWidths = (
  columnWidths: Record<string, number>,
  isRecentFiles: boolean,
) => {
  if (typeof window === "undefined") return;
  try {
    // Remove selection column before saving as base widths
    const baseWidths = { ...columnWidths };
    delete baseWidths.selection;

    const key = `filesTable_baseColumnWidths_v3_${isRecentFiles ? "recent" : "main"}`;
    localStorage.setItem(key, JSON.stringify(baseWidths));
  } catch {}
};

// Convert base widths to selection mode or normal mode
const convertBaseWidthsToMode = (
  baseWidths: Record<string, number>,
  isSelectionMode: boolean,
) => {
  if (!isSelectionMode) {
    return baseWidths;
  }

  // Convert to selection mode - scale down to make room for selection column
  const selectionColumnWidth = 5;
  const availableWidthForOthers = 100 - selectionColumnWidth;
  const currentTotal = Object.values(baseWidths).reduce(
    (sum, width) => sum + width,
    0,
  );
  const scaleFactor = availableWidthForOthers / currentTotal;

  const selectionModeWidths: Record<string, number> = {};
  Object.keys(baseWidths).forEach((key) => {
    selectionModeWidths[key] = baseWidths[key] * scaleFactor;
  });
  selectionModeWidths.selection = selectionColumnWidth;

  return selectionModeWidths;
};

type ExpandedFolderRowsProps = React.ComponentProps<typeof ExpandedFolderRows>;

/**
 * Per-render snapshot read by `DriveFileRow` through a ref — the row-level
 * counterpart of `cellCtxRef` (see below). `DriveFileRow` is memoized so
 * unchanged rows skip re-render entirely; event handlers and expanded-row
 * props read the CURRENT values through this ref at call/render time, so a
 * skipped render can never strand a stale closure.
 */
interface DriveRowCtx {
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

const NO_ITEMS: ActionItem[] = [];

/**
 * A top-level row's three-dots menu, its items built when it opens.
 *
 * `DriveFileRow` is memoized on the row's file, so a row is not re-rendered
 * when something else its menu depends on changes: the share listing
 * arriving after the rows (Copy link, View insights) or the app unlocking.
 * Building the items at open time reads the table's latest snapshot instead
 * of the one the row last rendered with.
 */
function RowActionMenu({
  buildItems,
  children,
}: {
  buildItems: () => ActionItem[];
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <TableActionMenu
      dropdownTitle=""
      items={open ? buildItems() : NO_ITEMS}
      open={open}
      onOpenChange={setOpen}
    >
      {children}
    </TableActionMenu>
  );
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
          "border-b-0 odd:bg-grey-light-200 even:bg-grey-light-400 hover:bg-grey-light-300 dark:odd:bg-black-500 dark:even:bg-black-primary-bg dark:hover:bg-black-300",
          rowState === "pending" && "animate-pulse",
          rowState === "error" && "bg-red-200/20",
          isDeleting && "opacity-50 cursor-not-allowed pointer-events-none",
          isSelectionMode && canSelectRow && "cursor-pointer",
          // A Cmd/Shift selection highlights the same way, without the mode.
          // Under the same `odd:`/`even:` variants as the stripes: a plain
          // `bg-` loses to them, which left a Cmd-clicked row looking
          // unselected.
          isSelectedRow &&
            canSelectRow &&
            "odd:bg-primary-60/10 even:bg-primary-60/10 dark:odd:bg-primary-60/20 dark:even:bg-primary-60/20",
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
                "px-2 py-[5px] border-x-0 border-r last:border-r-0 border-grey-dark-100 text-grey-dark-800 text-sm dark:border-black-300",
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
    // For the row "Retry sync" action: invalidate the drive's failures query
    // after a retry so the badge/reason clears immediately.
    const queryClient = useQueryClient();
    // Star / Unstar in every row menu; the drives on screen are fetched once.
    const starLabels = useMemo(() => rowLabels(allFiles ?? files), [allFiles, files]);
    const { isStarred: isRowStarred, toggleRow: toggleRowStar } = useStars(starLabels);
    const normalizedSubfolderPath = useMemo(() => {
      if (!currentSubfolderPath) return "";
      return currentSubfolderPath.replace(/^\/+|\/+$/g, "");
    }, [currentSubfolderPath]);

    // Shared with NameCell's failure badge, so the badge and the row menu
    // can never look up different rows.
    const resolveRelativePath = resolveRowRelativePath;

    const getFolderKey = useCallback(
      (file: FormattedUserFile, basePath = normalizedSubfolderPath) => {
        const name = file.actualFileName || file.name;
        const relativePath = resolveRelativePath(basePath, name);
        return `${file.label ?? ""}::${relativePath}`;
      },
      [normalizedSubfolderPath, resolveRelativePath],
    );

    const [expandedFolders, setExpandedFolders] = useState<
      Record<string, boolean>
    >({});
    const toggleFolderExpanded = useCallback((folderKey: string) => {
      setExpandedFolders((previous) => ({
        ...previous,
        [folderKey]: !previous[folderKey],
      }));
    }, []);
    // Share-feature gating: only show the menu item when the connected
    // hcfs-server advertises `shares: true`. The atom is populated once
    // per session by `useServerCapabilities` (mounted in SyncEventLogger).
    const shareEnabled = useAtomValue(shareFeatureEnabledAtom);
    const trashEnabled = useAtomValue(driveTrashEnabledAtom);
    const folderSharesEnabled = useAtomValue(folderShareFeatureEnabledAtom);
    // "Share folder" is live: always behind the folder-roles flag, else once
    // the server advertises folder grants.
    const folderGrantsEnabled = useFolderShareInviteOffered();
    // Which of this listing's rows sit in a drive shared WITH this account.
    const memberDriveLabels = useMemberDriveLabels();
    // "Edit image" is the screenshot editor: offered where capture is.
    const imageEditorEnabled = useCaptureAvailability() === "available";
    // Whether a folder in one of those drives may be shared by link: an
    // Editor or Manager, on a server that takes `owner_ss58` (hcfs #458).
    const memberFolderShares = useAtomValue(memberFolderSharesEnabledAtom);
    const writableMemberDriveLabels = useWritableMemberDriveLabels();
    // With folder roles on: drives somebody else owns where this account is a
    // Manager, so it may share a folder there too. Never a granted folder:
    // Manager is not a folder role.
    const folderRolesEnabled = FOLDER_ROLES_ENABLED;
    const manageableMemberDriveLabels = useManageableMemberDriveLabels();
    const manageableLabels = folderRolesEnabled
      ? manageableMemberDriveLabels
      : undefined;
    const setShareModalFile = useSetAtom(shareModalFileAtom);
    const fileInsightsItem = useFileInsightsItem();
    const copyLinkItem = useCopyLinkItem();
    const setInviteDialogTarget = useSetAtom(shareDialogAtom);
    const setManageAccessTarget = useSetAtom(shareDriveModalAtom);
    // The folders of this listing's drive shared on their own, for the
    // folder rows' "Manage access" item. One drive per listing, so the first
    // folder's label names it; the hook asks nothing for a member drive.
    const listingDriveLabel = useMemo(
      () => allFiles.find((f) => f.isFolder)?.label ?? null,
      [allFiles],
    );
    const sharedFolders = useOwnedFolderSharing(listingDriveLabel);
    const setRenameModalFile = useSetAtom(renameModalFileAtom);
    const enableFolderExpander = !isRecentFiles;
    // Enrich syncStatus with live snapshot data to distinguish uploads vs downloads.
    // Also suppress the "pending" upload arrow for files that just finished downloading
    // (they appear locally before the synced-set updates, so the backend marks them "pending").
    //
    // Matching uses snapshot `path` (full relative path) first, then falls back to
    // `fileName` (basename). The "Your Files" page lists all files as basenames
    // (actualFileName = "photo.jpg"), while subfolder views use relative paths
    // (actualFileName = "subfolder/photo.jpg"). The snapshot always has the full path.
    //
    // Subscribes to the deep-equal `actionableSyncFilesAtom` — NOT the raw
    // snapshot atom — so this (large) component only re-renders when a file's
    // status actually transitions, not on every ~250ms byte-progress tick.
    // The raw-atom subscription used to re-render every row 4×/second for the
    // whole duration of a sync, freezing scroll on long listings.
    const actionableFiles = useAtomValue(actionableSyncFilesAtom);

    const enrichedAllFiles = useMemo(() => {
      if (actionableFiles.length === 0) return allFiles;

      // Index by full path (preferred, no collisions) and basename (fallback)
      const actionByPath = new Map<string, "upload" | "download">();
      const actionByName = new Map<string, "upload" | "download">();
      const completedDownloadPaths = new Set<string>();
      const completedDownloadNames = new Set<string>();

      for (const f of actionableFiles) {
        if (f.phase === "inFlight") {
          actionByPath.set(f.path, f.action as "upload" | "download");
          actionByName.set(f.fileName, f.action as "upload" | "download");
        } else {
          completedDownloadPaths.add(f.path);
          completedDownloadNames.add(f.fileName);
        }
      }

      return allFiles.map((file) => {
        const key = file.actualFileName || file.name;
        const action = actionByPath.get(key) ?? actionByName.get(key);
        if (action) {
          const liveSyncStatus: FormattedUserFile["syncStatus"] =
            action === "download" ? "downloading" : "uploading";
          return { ...file, syncStatus: liveSyncStatus };
        }
        // File just finished downloading but backend still reports "pending"
        // because the synced-set hasn't refreshed yet — mark as synced.
        if (
          file.syncStatus === "pending" &&
          (completedDownloadPaths.has(key) || completedDownloadNames.has(key))
        ) {
          return { ...file, syncStatus: "synced" as const };
        }
        return file;
      });
    }, [allFiles, actionableFiles]);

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

    useEffect(() => {
      setExpandedFolders((previous) => {
        const validKeys = new Set(
          allFiles
            .filter((file) => file.isFolder)
            .map((file) => getFolderKey(file)),
        );
        const nextEntries = Object.entries(previous).filter(([key]) =>
          validKeys.has(key),
        );
        return Object.fromEntries(nextEntries);
      });
    }, [allFiles, getFolderKey]);

    useEffect(() => {
      setExpandedFolders({});
    }, [searchTerm, activeFilterCount, normalizedSubfolderPath, isRecentFiles]);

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
    const {
      isSelectionMode,
      selectedFiles,
      enterSelectionModeAndSelectFile,
      toggleFileSelection,
      toggleFolderSelection,
      removeFileFromSelection,
      addFilesToSelection,
      selectAllFiles,
      unselectAllFiles,
    } = useFileSelection();
    const driveMove = useDriveMove();
    const {
      isVisuallySelected,
      classifyVisualSelection,
      clearAggregateSelection,
    } = useFolderAggregateSelection();

    // State for captured files to delete (to handle timing issue with clearSelection)
    const [filesToDelete, setFilesToDelete] = useState<FormattedUserFile[]>([]);

    // ── Mid-deletion tracking ───────────────────────────────────────
    // Keys in this Set are items whose delete IPC is still in flight.
    // Mirrors hippius-console's `deletingItemKeys` so the same row
    // can't be deleted twice, double-clicked, navigated into, or have
    // its action menu re-opened while the backend works through it.
    // The ref is the source of truth (read synchronously inside
    // callbacks); state is mirrored only to retrigger renders.
    const [deletingItemKeys, setDeletingItemKeys] = useState<string[]>([]);
    const deletingItemKeysRef = useRef<Set<string>>(new Set());

    const syncDeletingItemKeys = useCallback((nextKeys: Set<string>) => {
      deletingItemKeysRef.current = nextKeys;
      setDeletingItemKeys(Array.from(nextKeys));
    }, []);

    const addDeletingItems = useCallback(
      (items: FormattedUserFile[], parentPath: string) => {
        const nextKeys = new Set(deletingItemKeysRef.current);
        items.forEach((item) =>
          nextKeys.add(getDeletionItemKey(item, parentPath)),
        );
        syncDeletingItemKeys(nextKeys);
      },
      [syncDeletingItemKeys],
    );

    const removeDeletingItems = useCallback(
      (items: FormattedUserFile[], parentPath: string) => {
        const nextKeys = new Set(deletingItemKeysRef.current);
        items.forEach((item) =>
          nextKeys.delete(getDeletionItemKey(item, parentPath)),
        );
        syncDeletingItemKeys(nextKeys);
      },
      [syncDeletingItemKeys],
    );

    /**
     * Checks if `file` is currently mid-deletion. The lookup key combines
     * `label` + full relative path; folder rows must be passed the
     * `parentPath` they were rendered in so two folders that share a
     * basename in different locations don't disable each other.
     */
    const isItemDeleting = useCallback(
      (file: FormattedUserFile, parentPath: string) =>
        deletingItemKeysRef.current.has(getDeletionItemKey(file, parentPath)),
      // deletingItemKeys is in deps so consumers re-render when the set
      // changes; the ref read is intentional (it's always up-to-date).
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [deletingItemKeys],
    );

    const { mutate: deleteFiles, isPending: isDeleting } = useDeleteFile({
      files: filesToDelete,
    });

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

    // Delete in the row menu: Move to Trash runs at once (Undo in its
    // toast); Delete, and Delete forever, select the row for the bar's
    // confirmation as before.
    const { run: runDeleteMenu, labelFor: deleteMenuLabelFor } = useDeleteMenuAction();
    const handleDeleteFile = useCallback(
      (file: FormattedUserFile) => {
        // Don't allow re-entering delete flow for a row that's already
        // mid-deletion — the action menu shouldn't get here anyway
        // because it disables the item, but guard defensively.
        if (isItemDeleting(file, normalizedSubfolderPath)) return;
        // Annotate the row with its parent path so the selection
        // context can build a unique key for folders sharing a name.
        const annotated = {
          ...file,
          parentRelativePath: file.isFolder
            ? normalizedSubfolderPath
            : file.parentRelativePath,
        };
        runDeleteMenu(annotated, () => enterSelectionModeAndSelectFile(annotated));
      },
      [
        enterSelectionModeAndSelectFile,
        isItemDeleting,
        normalizedSubfolderPath,
        runDeleteMenu,
      ],
    );

    // "Select" in a row menu: open the checkboxes with this row ticked,
    // annotated like Delete's selection (a folder row carries only its
    // name, so where it was listed keeps its key unique). A row in an
    // expanded subtree passes its own folder.
    const handleSelectRow = useCallback(
      (file: FormattedUserFile, parentSubFolderPath?: string) => {
        enterSelectionModeAndSelectFile({
          ...file,
          parentRelativePath: file.isFolder
            ? (parentSubFolderPath ?? normalizedSubfolderPath)
            : file.parentRelativePath,
        });
      },
      [enterSelectionModeAndSelectFile, normalizedSubfolderPath],
    );

    // Handle file deletion with captured files from confirmation dialog
    const handleDeleteSelectedFiles = useCallback(
      (capturedFiles: FormattedUserFile[], turnOffLinks?: string[][], mode?: DeleteMode) => {
        if (capturedFiles.length === 0) return;
        // Each file's links to turn off ("Also turn off its links"), kept
        // with the file through the filtering below.
        const links = turnOffLinks
          ? new Map(capturedFiles.map((f, i) => [f, turnOffLinks[i] ?? []] as const))
          : undefined;

        // Filter out anything already mid-deletion so a fast double-tap
        // can't queue the same delete twice.
        const fresh = capturedFiles.filter(
          (f) =>
            !deletingItemKeysRef.current.has(
              getDeletionItemKey(
                f,
                f.isFolder ? (f.parentRelativePath ?? "") : "",
              ),
            ),
        );
        if (fresh.length === 0) return;

        // Mark every targeted row as mid-deletion BEFORE kicking off
        // the mutation so the table re-renders with disabled state on
        // the very next paint. The parentPath here mirrors what the
        // row was rendered with so the key matches lookups in the
        // table body.
        fresh.forEach((f) => {
          const parentPath = f.isFolder ? (f.parentRelativePath ?? "") : "";
          addDeletingItems([f], parentPath);
        });

        setFilesToDelete(fresh);

        // setTimeout matches the pre-existing pattern: it lets the
        // useDeleteFile hook re-initialise with `filesToDelete`
        // before `deleteFiles` reads its mutation function.
        setTimeout(() => {
          deleteFiles({ turnOffLinks: links, mode }, {
            onSettled: () => {
              fresh.forEach((f) => {
                const parentPath = f.isFolder
                  ? (f.parentRelativePath ?? "")
                  : "";
                removeDeletingItems([f], parentPath);
              });
              setFilesToDelete([]);
            },
          });
        }, 100);
      },
      [deleteFiles, addDeletingItems, removeDeletingItems],
    );

    // Move to Trash from a menu or the viewer, without the selection bar.
    const runTrashRequest = useCallback(
      (files: FormattedUserFile[]) => handleDeleteSelectedFiles(files, undefined, "trash"),
      [handleDeleteSelectedFiles],
    );

    const createTableItems = useCallback(
      (
        file: FormattedUserFile,
        fileType: string | null,
        canPreview: boolean = true,
        folderExpansion?: { expanded: boolean; onToggle: () => void },
        // Parent path inside the sync drive when the action menu is
        // built for a row in an inline-expanded subtree. Without it,
        // the "Open" item would inherit the page URL's subFolderPath
        // and skip the intermediate folders the user expanded into.
        parentSubFolderPath?: string,
        // Sibling rows of an inline-expanded subtree, forwarded into the
        // viewer by the "View" item so the thumbnail rail / prev-next
        // walk the folder the file lives in (see handleSetSelectedFile).
        previewSiblings?: FormattedUserFile[],
      ) => {
        // Compute folderUrl if file is a folder
        let folderUrl: string | undefined = undefined;
        if (file.isFolder) {
          // A page whose rows come from many drives (Starred) says where a
          // folder opens; elsewhere the Drive's own link.
          folderUrl =
            pageFolderHref(driveRoute, file, parentSubFolderPath) ??
            generateFolderUrl(file, getParam, parentSubFolderPath, drivePagePath)
              .url;
        }

        // Action-menu items disable themselves when their row is
        // mid-deletion. The parent-path used for the key MUST match
        // what the row was rendered with: top-level rows use
        // `normalizedSubfolderPath`, nested rows use the calling
        // ExpandedFolderRows' `folderRelativePath` (passed via
        // `parentSubFolderPath`).
        const itemDeleting = isItemDeleting(
          file,
          parentSubFolderPath ?? normalizedSubfolderPath,
        );

        // Star / Unstar goes right after Download (after Open where there
        // is no Download), resolved against the folder the row lives in.
        const starBase = parentSubFolderPath ?? normalizedSubfolderPath;
        const starItem = canStar(file, starBase)
          ? starMenuItem(
              isRowStarred(file, starBase),
              () => void toggleRowStar(file, starBase),
              itemDeleting,
            )
          : null;

        const expandItems: ActionItem[] =
          file.isFolder && folderExpansion
            ? [
                {
                  icon: folderExpansion.expanded ? (
                    <ChevronDown className="size-4" />
                  ) : (
                    <ChevronRight className="size-4" />
                  ),
                  itemTitle: folderExpansion.expanded
                    ? "Collapse Folder"
                    : "Expand Folder",
                  onItemClick: folderExpansion.onToggle,
                  disabled: itemDeleting,
                },
              ]
            : [];
        const openItems: ActionItem[] =
          file.isFolder && folderUrl
            ? [
                {
                  icon: <Folder className="size-4" />,
                  itemTitle: "Open",
                  onItemClick: () => {
                    router.push(folderUrl);
                  },
                  disabled: itemDeleting,
                },
              ]
            : [];

        // A whole drive's row (Starred): expand, open, star. Its source is
        // the drive's sync root, so every other item would act on the whole
        // drive folder.
        if (file.isDriveRoot) {
          return withStarItem([...expandItems, ...openItems], starItem);
        }

        return withStarItem([
          ...expandItems,
          ...openItems,
          // Cloud-only FOLDER rows have no zip-export source (the pack walks
          // the local sync root) — per-file downloads still work via
          // download_remote_file, so only the folder case hides.
          ...(isCloudOnlyRow(file) && file.isFolder
            ? []
            : [
                {
                  icon: <Download className="size-4" />,
                  itemTitle: "Download",
                  onItemClick: () => handleDownload(file),
                  disabled: itemDeleting,
                },
              ]),
          // A refused file offers Dismiss, an undecryptable one nothing: the
          // action follows the saved failure's kind (`failedRowAction`).
          ...(() => {
            if (file.isFolder || file.syncStatus !== "failed" || !file.label) {
              return [];
            }
            const item = failedRowMenuItem({
              label: file.label,
              relativePath: resolveRelativePath(
                parentSubFolderPath ?? normalizedSubfolderPath,
                file.actualFileName || file.name,
              ),
              queryClient,
              polkadotAddress,
              disabled: itemDeleting,
            });
            return item ? [item] : [];
          })(),
          ...(!file.isFolder && isPreviewableFileName(file.name) && canPreview
            ? [
                {
                  icon: <Icons.Eye className="size-4" />,
                  itemTitle: "View",
                  onItemClick: () =>
                    handleSetSelectedFile(file, previewSiblings),
                  disabled: itemDeleting,
                },
              ]
            : []),
          // The screenshot editor, for a PNG or JPEG in an own drive synced
          // here (Rust checks again and opens it over this page).
          ...(offersImageEditor({
            name: file.name,
            isFolder: Boolean(file.isFolder),
            label: file.label,
            cloudOnly: isCloudOnlyRow(file),
            serverFileId: file.fileId,
            memberDrive: isMemberDriveLabel(file.label, memberDriveLabels),
          }, imageEditorEnabled)
            ? [
                {
                  icon: <PenLine className="size-4" />,
                  itemTitle: "Edit image",
                  onItemClick: () => {
                    if (!file.label) return;
                    openFileInEditor(
                      file.label,
                      resolveRelativePath(
                        parentSubFolderPath ?? normalizedSubfolderPath,
                        file.actualFileName || file.name,
                      ),
                      // A picture only on the server is edited by its id.
                      { fileId: file.fileId, arionHash: file.arionCid },
                    ).catch((error) => toast.error(tauriErrorMessage(error)));
                  },
                  disabled: itemDeleting,
                },
              ]
            : []),

          // Nothing on disk to reveal for a cloud-only row — hiding beats
          // showing an action that can only error into a toast.
          ...(isCloudOnlyRow(file)
            ? []
            : [
                {
                  icon: <FolderOpen className="size-4" />,
                  itemTitle: `Reveal in ${fileManagerLabel()}`,
                  onItemClick: async () => {
                    try {
                      await revealFile({
                        sourcePath: file.source,
                        label: file.label,
                        accountId: polkadotAddress ?? undefined,
                        fileName: file.actualFileName || file.name,
                      });
                    } catch (error) {
                      console.error("Failed to reveal file in file manager:", error);
                      toast.error(tauriErrorMessage(error));
                    }
                  },
                  disabled: itemDeleting,
                },
                // A copy of a file on this computer, next to Reveal; folders
                // are left out (a capture or a document is what people drop
                // on the Desktop).
                ...(file.isFolder
                  ? []
                  : [
                      {
                        icon: <MonitorDown className="size-4" />,
                        itemTitle: "Save to Desktop",
                        onItemClick: async () => {
                          try {
                            toast.success(
                              await saveFileToDesktop({
                                sourcePath: file.source,
                                label: file.label,
                                accountId: polkadotAddress ?? undefined,
                                fileName: file.actualFileName || file.name,
                              }),
                            );
                          } catch (error) {
                            toast.error(tauriErrorMessage(error));
                          }
                        },
                        disabled: itemDeleting,
                      },
                    ]),
              ]),
          {
            icon: <Icons.InfoCircle className="size-4" />,
            itemTitle: `${file?.isFolder ? "Folder" : "File"} Details`,
            onItemClick: () => localHandleShowFileDetails(file),
            disabled: itemDeleting,
          },
          ...(() => {
            const contentHash = arionContentHash(file);
            if (!contentHash) return [];
            return [
              {
                icon: <Icons.SendSquare2 className="size-4" />,
                itemTitle: "View on Explorer",
                onItemClick: async () => {
                  try {
                    await openUrl(fileTrackerUrl(contentHash));
                  } catch (error) {
                    console.error("Failed to open Explorer:", error);
                  }
                },
                disabled: itemDeleting,
              },
            ];
          })(),
          // Copy link: the link the row already has, directly above Share
          // via link (which makes a new one). Nothing for a row with no link.
          ...copyLinkItem(
            file,
            linkPathFor(file, parentSubFolderPath ?? normalizedSubfolderPath),
          ),
          // Share via link — same gating as the right-click context menu in
          // `app/components/ui/context-menu/index.tsx`. A FILE must be fully
          // uploaded so the recipient's anonymous fetch succeeds. A FOLDER
          // mints a live browsable link server-side, so it is shown but
          // disabled until the server confirms the `folder_shares` capability
          // (`canShareFolder`) — visible-but-disabled, like Rename, so the
          // capability is discoverable rather than silently absent.
          // A FOLDER on a drive shared with this account is not offered at
          // all: only its owner can mint a folder link (`offersShareAction`).
          ...((file.isFolder || file.syncStatus === "synced") &&
          shareEnabled &&
          offersShareAction(file, memberDriveLabels, {
            memberFolderShares,
            writableMemberDriveLabels,
          })
            ? [
                {
                  icon: <Link2 className="size-4" />,
                  itemTitle: "Share via link",
                  onItemClick: () => {
                    if (file.isFolder && !canShareFolder(file, folderSharesEnabled)) {
                      return;
                    }
                    // `parentSubFolderPath` is the expanded subtree's own path;
                    // falling back to the page's path would resolve a nested
                    // folder against the drive root and share a DIFFERENT
                    // folder. Same expression as the delete and retry items.
                    setShareModalFile(
                      shareTargetFor(
                        file,
                        parentSubFolderPath ?? normalizedSubfolderPath,
                      ),
                    );
                  },
                  disabled:
                    itemDeleting ||
                    (file.isFolder && !canShareFolder(file, folderSharesEnabled)),
                  tooltip:
                    !itemDeleting &&
                    file.isFolder &&
                    !canShareFolder(file, folderSharesEnabled)
                      ? FOLDER_SHARE_DISABLED_TOOLTIP
                      : undefined,
                },
              ]
            : []),
          // View insights for any file, after Share via link.
          ...fileInsightsItem(
            file,
            shareTargetFor(file, parentSubFolderPath ?? normalizedSubfolderPath).relativePath,
          ),
          ...(SHARED_DRIVES_ENABLED &&
          file.isFolder &&
          (!isMemberDriveLabel(file.label, memberDriveLabels) ||
            Boolean(file.label && manageableLabels?.has(file.label)))
            ? [
                {
                  icon: <FolderInput className="size-4" />,
                  itemTitle: "Share folder",
                  onItemClick: () => {
                    if (
                      !canShareFolderGrant(
                        file,
                        folderGrantsEnabled,
                        memberDriveLabels,
                        manageableLabels,
                      )
                    ) {
                      return;
                    }
                    if (!file.label) return;
                    const pathPrefix = folderGrantPathPrefix(
                      file,
                      parentSubFolderPath ?? normalizedSubfolderPath ?? "",
                    );
                    if (!pathPrefix) return;
                    setInviteDialogTarget({
                      label: file.label,
                      folderName: file.name,
                      pathPrefix,
                    });
                  },
                  disabled:
                    itemDeleting ||
                    !canShareFolderGrant(
                      file,
                      folderGrantsEnabled,
                      memberDriveLabels,
                      manageableLabels,
                    ),
                  tooltip:
                    !itemDeleting &&
                    !canShareFolderGrant(
                      file,
                      folderGrantsEnabled,
                      memberDriveLabels,
                      manageableLabels,
                    )
                      ? FOLDER_GRANT_DISABLED_TOOLTIP
                      : undefined,
                },
              ]
            : []),
          // "Manage access" on a folder shared on its own: the same panel its
          // row mark opens, scoped to the folder. Only where the mark is.
          ...(() => {
            if (!SHARED_DRIVES_ENABLED || !file.isFolder || !file.label) return [];
            const pathPrefix = folderSharingKey(
              folderGrantPathPrefix(
                file,
                parentSubFolderPath ?? normalizedSubfolderPath ?? "",
              ),
            );
            if (file.label !== listingDriveLabel || !sharedFolders.has(pathPrefix)) {
              return [];
            }
            const label = file.label;
            return [
              {
                icon: <Users className="size-4" />,
                itemTitle: "Manage access",
                onItemClick: () =>
                  setManageAccessTarget({
                    label,
                    folderName: file.name,
                    pathPrefix,
                  }),
                disabled: itemDeleting,
              },
            ];
          })(),
          // Rename shares the delete-style gating plus the local-presence
          // gate in `canRenameFile`. Absent where this account's role in
          // somebody else's drive cannot write (`offersWriteAction`).
          ...(offersWriteAction(file, memberDriveLabels, writableMemberDriveLabels)
            ? [
                {
                  icon: <Pencil className="size-4" />,
                  itemTitle: "Rename",
                  disabled: itemDeleting || !canRenameFile(file),
                  tooltip:
                    !itemDeleting && !canRenameFile(file)
                      ? RENAME_DISABLED_TOOLTIP
                      : undefined,
                  onItemClick: () => {
                    if (!itemDeleting && canRenameFile(file)) {
                      setRenameModalFile(file);
                    }
                  },
                },
              ]
            : []),
          // Move to…: the Rename gates, offered only inside a drive folder.
          ...(driveMove?.offersMove(file)
            ? [
                {
                  icon: <FolderSymlink className="size-4" />,
                  itemTitle: "Move to\u2026",
                  disabled: itemDeleting || !driveMove.canMove(file),
                  tooltip:
                    !itemDeleting && !driveMove.canMove(file)
                      ? MOVE_DISABLED_TOOLTIP
                      : undefined,
                  onItemClick: () => {
                    if (!itemDeleting && driveMove.canMove(file)) {
                      driveMove.openMoveDialog(
                        [file],
                        parentSubFolderPath ?? normalizedSubfolderPath,
                      );
                    }
                  },
                },
              ]
            : []),
          // Select: with Trash on, Delete moves this one row at once, so
          // this is how many rows are picked and moved together.
          ...(offersSelectOnRow(
            file,
            trashEnabled,
            offersWriteAction(file, memberDriveLabels, writableMemberDriveLabels),
          )
            ? [
                {
                  icon: <SquareCheck className="size-4" />,
                  itemTitle: SELECT_LABEL,
                  disabled: itemDeleting,
                  onItemClick: () => {
                    if (!itemDeleting) handleSelectRow(file, parentSubFolderPath);
                  },
                },
              ]
            : []),
          // Delete is gated by both sync state (unassigned files are
          // mid-upload) and live deletion state (already in flight). A
          // cloud-only row has it only while the server has Trash (Rust
          // trashes it on Hippius) and where this account can write;
          // `offersDeleteOnRow` decides.
          ...(!offersDeleteOnRow(
            file,
            trashEnabled,
            offersWriteAction(file, memberDriveLabels, writableMemberDriveLabels),
          )
            ? []
            : [
                {
                  icon: <Icons.Trash className="size-4" />,
                  itemTitle: !file.isAssigned
                    ? "Delete (Syncing in progress...)"
                    : itemDeleting
                      ? "Deleting..."
                      : deleteMenuLabelFor(file),
                  disabled: !file.isAssigned || itemDeleting,
                  tooltip: !file.isAssigned
                    ? "This file is currently being synced and cannot be deleted yet. Please wait for the sync to complete."
                    : itemDeleting
                      ? "This item is already being deleted."
                      : undefined,
                  onItemClick: () => {
                    if (file.isAssigned && !itemDeleting) {
                      handleDeleteFile(file);
                    }
                  },
                  variant: "destructive" as const,
                },
              ]),
        ], starItem);
      },
      [
        isRowStarred,
        toggleRowStar,
        handleDownload,
        handleSetSelectedFile,
        localHandleShowFileDetails,
        handleDeleteFile,
        handleSelectRow,
        deleteMenuLabelFor,
        trashEnabled,
        getParam,
        drivePagePath,
        driveRoute,
        router,
        polkadotAddress,
        shareEnabled,
        folderSharesEnabled,
        // Missing before: a folder row's "Share folder" item kept whatever
        // capability answer the first render saw, so it stayed disabled after
        // the server confirmed folder grants.
        folderGrantsEnabled,
        memberDriveLabels,
        imageEditorEnabled,
        memberFolderShares,
        writableMemberDriveLabels,
        manageableLabels,
        setShareModalFile,
        copyLinkItem,
        setInviteDialogTarget,
        setManageAccessTarget,
        listingDriveLabel,
        sharedFolders,
        setRenameModalFile,
        driveMove,
        isItemDeleting,
        normalizedSubfolderPath,
        resolveRelativePath,
        queryClient,
        fileInsightsItem,
      ],
    );

    // Latest-render snapshot for the column render functions below.
    //
    // `flexRender` mounts a function `cell:`/`header:` as a COMPONENT TYPE,
    // so React compares it by identity: rebuilding the columns array hands
    // every cell a brand-new type, and React unmounts/remounts every cell
    // subtree. With `files` (a new array on every refetch) in the old
    // dependency list, each background refetch during a sync tore down all
    // cells — closing the progress badge's open tooltip under the cursor
    // and restarting hover transitions ("blinking" preview icons).
    //
    // The render functions read everything volatile through this ref, which
    // is reassigned every render: any change here also re-renders the table
    // body, so cells re-render with current values, while the columns array
    // — and with it every cell's component identity — stays stable.
    const cellCtxRef = useRef({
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
    });
    cellCtxRef.current = {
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
    };

    // Stable columns: `isSelectionMode` / `showUploadedBy` change STRUCTURE
    // (add/remove selection or Added by) — rare explicit context switches
    // where a one-off cell remount is fine.
    const columns = useMemo(() => {
      const selectionColumn = !isSelectionMode
        ? []
        : [
            columnHelper.display({
              id: "selection",
              header: () => {
                return (
                  <div className="flex justify-center items-center h-full">
                    <SelectionHeaderColumn files={cellCtxRef.current.files} />
                  </div>
                );
              },
              cell: ({ row }) => (
                <div className="flex justify-center items-center h-full px-2">
                  <SelectionColumn row={row} />
                </div>
              ),
            }),
          ];
      // Mirrors the row layout used by ExpandedFolderRows so top-level
      // and nested rows align icon-to-icon: a fixed-width chevron slot
      // (folders get an interactive button, files get an empty spacer)
      // followed by the existing NameCell or dialog-trigger content.
      // Runs at cell render time, so reading the ref here is always fresh.
      const renderNameCellWithExpander = (
        file: FormattedUserFile,
        children: React.ReactNode,
      ) => {
        const {
          getFolderKey,
          expandedFolders,
          drivePaths,
          enableFolderExpander,
          toggleFolderExpanded,
          hasAnyFolder,
        } = cellCtxRef.current;
        const folderKey = file.isFolder ? getFolderKey(file) : "";
        const isExpanded = file.isFolder
          ? Boolean(expandedFolders[folderKey])
          : false;
        const canExpand = canExpandFolderRow({
          enableFolderExpander,
          isFolder: Boolean(file.isFolder),
          source: file.source,
          label: file.label,
          syncPath: file.label ? drivePaths[file.label] : undefined,
        });
        return (
          <div className="flex items-center min-w-0 gap-2 py-[5px] pl-2 pr-2">
            {hasAnyFolder ? (
              <NameCellExpander
                expanded={isExpanded}
                interactive={canExpand}
                isFolder={Boolean(file.isFolder)}
                onToggle={
                  canExpand ? () => toggleFolderExpanded(folderKey) : undefined
                }
              />
            ) : null}
            <div className="min-w-0 flex-1">{children}</div>
          </div>
        );
      };
      const triggerClass = "min-w-0 px-0 py-0";
      const uploaderColumn = !showUploadedBy
        ? []
        : [
            columnHelper.display({
              id: "added_by",
              header: "Added by",
              enableSorting: false,
              cell: ({ row }) => {
                const file = row.original;
                const {
                  sessionSs58,
                  driveOwnerSs58: ownerSs58,
                  driveOwnerName: ownerName,
                } = cellCtxRef.current;
                // No `truncate` here: the label shortens itself in the middle,
                // and an end ellipsis on top of it drew a second "…".
                return (
                  <div className="text-grey-dark-800 text-xs font-medium min-w-0 overflow-hidden whitespace-nowrap tracking-[-0.24px]">
                    <UploaderCell
                      uploadedBy={file.uploadedBy}
                      uploadedByName={file.uploadedByName}
                      uploadedByEmail={file.uploadedByEmail}
                      isFolder={file.isFolder}
                      sessionSs58={sessionSs58}
                      driveOwnerSs58={ownerSs58}
                      driveOwnerName={ownerName}
                    />
                  </div>
                );
              },
            }),
          ];
      return [
        ...selectionColumn,
        columnHelper.accessor("name", {
          header: "Name",
          enableSorting: true,
          id: "name",
          sortingFn: (rowA, rowB, columnId) =>
            macosNameCmp(
              rowA.getValue<string>(columnId) ?? "",
              rowB.getValue<string>(columnId) ?? "",
            ),
          minSize: 200,
          maxSize: 1000,
          cell: (info) => {
            const { handleSetSelectedFile } = cellCtxRef.current;
            const file = info.row.original;
            const { fileFormat } = getFilePartsFromFileName(info.getValue());
            const fileType = getFileTypeFromExtension(fileFormat || null);
            const nameNode = (
              <NameCell
                rawName={info.getValue()}
                actualName={file.actualFileName}
                label={file.label}
                arionHash={file.arionHash}
                isAssigned={file.isAssigned}
                fileType={fileType || "document"}
                isPreviewable={!isSelectionMode}
                isFolder={file.isFolder}
                source={file.source}
                mainReqHash={file.mainReqHash}
                syncStatus={file.syncStatus}
                onManageShare={(ids) => router.push(sharesPageHref(ids))}
                file={file}
              />
            );

            // One trigger for every previewable type: the row says "open this
            // file", the unified dialog decides what renders it.
            let content: React.ReactNode = nameNode;
            if (!isSelectionMode && !file.isFolder && isPreviewableFileName(file.name)) {
              content = (
                <PreviewTrigger
                  onClick={() => handleSetSelectedFile(file)}
                  className={triggerClass}
                >
                  {nameNode}
                </PreviewTrigger>
              );
            }

            return renderNameCellWithExpander(file, content);
          },
        }),
        columnHelper.accessor("size", {
          header: "Size",
          enableSorting: true,
          id: "size",
          cell: (cell) => {
            const value = cell.getValue();
            const status = cell.row.original.syncStatus;
            if (cell.row.original.tempData) return "...";
            if (omitsBilledSize(status)) {
              return (
                <div className="truncate text-grey-dark-800 text-xs">—</div>
              );
            }
            // An empty folder is "0 B", as on the web; any other missing size is unknown.
            const empty = isKnownEmptyFolder(cell.row.original);
            if ((value === undefined || value === 0) && !empty) return "Unknown";
            return (
              <div className="text-grey-dark-800 text-xs font-medium truncate tracking-[-0.24px]">
                {formatBytesFromBigInt(BigInt(value ?? 0))}
              </div>
            );
          },
        }),
        ...uploaderColumn,
        columnHelper.accessor("createdAt", {
          header: "Date Uploaded",
          enableSorting: true,
          id: "date_uploaded",
          cell: (cell) => {
            const createdAt = cell.row.original.createdAt;
            return createdAt === 0 ? (
              <div className="truncate text-grey-dark-800 text-xs">—</div>
            ) : (
              <div className="truncate">
                <FormattedTimestamp
                  timestamp={createdAt}
                  className="text-grey-dark-800 text-xs font-medium tracking-[-0.24px]"
                />
              </div>
            );
          },
        }),
        columnHelper.accessor(
          (row) => {
            const { fileFormat } = getFilePartsFromFileName(row.name);
            const fileType = getFileTypeFromExtension(fileFormat || null);
            return row.isFolder ? "Folder" : getFileTypeDisplayLabel(fileType);
          },
          {
            header: "File Type",
            id: "type",
            enableSorting: true,
            cell: ({ getValue }) => {
              const value = getValue();
              return (
                <div className="flex flex-col">
                  <div className="text-grey-dark-800 text-xs font-medium truncate tracking-[-0.24px]">
                    {value}
                  </div>
                </div>
              );
            },
          },
        ),
        columnHelper.display({
          id: "actions",
          header: "",
          minSize: 40,
          maxSize: 60,
          enableResizing: false,
          cell: ({ cell }) => {
            const {
              getFolderKey,
              expandedFolders,
              drivePaths,
              enableFolderExpander,
              toggleFolderExpanded,
            } = cellCtxRef.current;
            const file = cell.row.original;
            const { name } = file;
            const { fileFormat } = getFilePartsFromFileName(name);
            const fileType = getFileTypeFromExtension(fileFormat || null);
            const folderKey = file.isFolder ? getFolderKey(file) : "";
            const isExpanded =
              file.isFolder && folderKey
                ? Boolean(expandedFolders[folderKey])
                : false;
            const canExpand =
              file.isFolder &&
              enableFolderExpander &&
              Boolean(file.label && drivePaths[file.label]);
            // Read the table's snapshot when the menu opens: the
            // `createTableItems` this cell rendered with may predate the
            // share listing (see `RowActionMenu`).
            const buildMenuItems = () =>
              cellCtxRef.current.createTableItems(
                file,
                fileType,
                true,
                canExpand
                  ? {
                      expanded: isExpanded,
                      onToggle: () => toggleFolderExpanded(folderKey),
                    }
                  : undefined,
              );

            return (
              <div className="flex justify-center items-center">
                <RowActionMenu buildItems={buildMenuItems}>
                  <Button
                    variant="ghost"
                    size="auto"
                    className="h-6 w-6 p-0 text-grey-70 action-menu-area"
                  >
                    <MoreVertical className="size-4" />
                  </Button>
                </RowActionMenu>
              </div>
            );
          },
        }),
      ];
      // Everything volatile is read through cellCtxRef at render time (see
      // the comment above) — adding it here would defeat the stable cell
      // identity this memo exists to provide.
    }, [isSelectionMode, showUploadedBy]);

    const [columnWidths, setColumnWidths] = useState(() => {
      const baseWidths = getStoredBaseColumnWidths(
        isRecentFiles,
        showUploadedBy,
      );
      return convertBaseWidthsToMode(baseWidths, isSelectionMode);
    });

    const [isResizing, setIsResizing] = useState(false);
    const [resizeData, setResizeData] = useState<{
      columnId: string;
      startX: number;
      startWidth: number;
      nextColumnId: string;
      nextStartWidth: number;
    } | null>(null);
    const [justResized, setJustResized] = useState(false);

    // Load base widths when file context or Added by visibility changes
    useEffect(() => {
      const baseWidths = getStoredBaseColumnWidths(
        isRecentFiles,
        showUploadedBy,
      );
      const newWidths = convertBaseWidthsToMode(baseWidths, isSelectionMode);
      setColumnWidths(newWidths);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isRecentFiles, showUploadedBy]);

    useEffect(() => {
      const timeoutId = setTimeout(() => {
        saveBaseColumnWidths(columnWidths, isRecentFiles);
      }, 300);
      return () => clearTimeout(timeoutId);
    }, [columnWidths, isRecentFiles]);

    // Handle smooth transition when entering/exiting selection mode
    const [prevSelectionMode, setPrevSelectionMode] = useState(isSelectionMode);

    useEffect(() => {
      if (prevSelectionMode !== isSelectionMode) {
        setPrevSelectionMode(isSelectionMode);

        setColumnWidths((prevWidths: Record<string, number>) => {
          // Get the base widths (without selection column) from current widths
          const baseWidths = { ...prevWidths };
          delete baseWidths.selection;

          // If we have selection column currently, convert back to base proportions
          if (prevWidths.selection) {
            const currentTotal = Object.values(baseWidths).reduce(
              (sum, width) => sum + width,
              0,
            );
            const scaleFactor = 100 / currentTotal;
            Object.keys(baseWidths).forEach((key) => {
              baseWidths[key] = baseWidths[key] * scaleFactor;
            });
          }

          // Convert base widths to the new mode
          return convertBaseWidthsToMode(baseWidths, isSelectionMode);
        });
      }
    }, [isSelectionMode, prevSelectionMode]);

    const handleResizeStart = useCallback(
      (columnId: string, startX: number) => {
        const columnIds = Object.keys(columnWidths);
        const currentIndex = columnIds.indexOf(columnId);
        const nextColumnId = columnIds[currentIndex + 1];

        if (
          nextColumnId &&
          columnId !== "actions" &&
          columnId !== "selection"
        ) {
          setIsResizing(true);
          setResizeData({
            columnId,
            startX,
            startWidth: columnWidths[columnId],
            nextColumnId,
            nextStartWidth: columnWidths[nextColumnId],
          });
        }
      },
      [columnWidths],
    );

    const handleResizeMove = useCallback(
      (clientX: number) => {
        if (!resizeData || !isResizing) return;

        // Use requestAnimationFrame for smoother updates
        requestAnimationFrame(() => {
          const diff = clientX - resizeData.startX;
          // Increase sensitivity by using a more responsive calculation
          // Base the percentage on a standard table width for consistent feel
          const standardTableWidth = 1200; // Standard table width for calculation
          const sensitivity = 2.2; // Multiplier for increased responsiveness
          const diffPercent = (diff / standardTableWidth) * 100 * sensitivity;

          const proposedCurrentWidth = resizeData.startWidth + diffPercent;
          const proposedNextWidth = resizeData.nextStartWidth - diffPercent;

          const currentMinWidth =
            MIN_COLUMN_WIDTHS[
              resizeData.columnId as keyof typeof MIN_COLUMN_WIDTHS
            ] || 5;
          const nextMinWidth =
            MIN_COLUMN_WIDTHS[
              resizeData.nextColumnId as keyof typeof MIN_COLUMN_WIDTHS
            ] || 5;

          // Only apply minimum constraints if the proposed width would be below minimum
          const newCurrentWidth =
            proposedCurrentWidth < currentMinWidth
              ? currentMinWidth
              : Math.min(80, proposedCurrentWidth);
          const newNextWidth =
            proposedNextWidth < nextMinWidth
              ? nextMinWidth
              : Math.min(80, proposedNextWidth);

          // Only update if both columns respect their minimums
          if (
            newCurrentWidth >= currentMinWidth &&
            newNextWidth >= nextMinWidth
          ) {
            setColumnWidths((prev: Record<string, number>) => ({
              ...prev,
              [resizeData.columnId]: newCurrentWidth,
              [resizeData.nextColumnId]: newNextWidth,
            }));
          }
        });
      },
      [resizeData, isResizing],
    );
    const handleResizeEnd = useCallback(() => {
      setIsResizing(false);
      setResizeData(null);
      setJustResized(true);
      // Clear the flag after a short delay to allow normal clicking
      setTimeout(() => {
        setJustResized(false);
      }, 100);
    }, []);

    useEffect(() => {
      if (!isResizing) return;

      const handleMouseMove = (e: MouseEvent) => handleResizeMove(e.clientX);
      const handleMouseUp = () => handleResizeEnd();

      document.addEventListener("mousemove", handleMouseMove);
      document.addEventListener("mouseup", handleMouseUp);

      return () => {
        document.removeEventListener("mousemove", handleMouseMove);
        document.removeEventListener("mouseup", handleMouseUp);
      };
    }, [isResizing, handleResizeMove, handleResizeEnd]);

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
                    "h-8 px-2 py-2 border-x-0 border-r last:border-r-0 border-grey-dark-100 text-grey-dark-600 dark:bg-black-600 dark:border-black-300 dark:hover:bg-black-400",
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

    /**
     * Cascade ancestor (singular) — the top-level folder row that is
     * currently selected and contains every visible row at this level.
     * The console supports an arbitrary-depth chain; on desktop the
     * top-level table only ever renders one level (drilling deeper
     * happens inside `ExpandedFolderRows`), so a single optional
     * ancestor is enough here. Deeper chains are propagated into the
     * expanded rows separately.
     */
    const cascadeAncestor = useMemo<FormattedUserFile | null>(() => {
      for (const sel of selectedFiles) {
        if (!sel.isFolder) continue;
        if ((sel.parentRelativePath ?? "") === normalizedSubfolderPath) {
          // A folder rendered at this level is selected — every row
          // below it that's a strict descendant should cascade-render.
          return sel;
        }
      }
      return null;
    }, [selectedFiles, normalizedSubfolderPath]);

    const cascadeAncestorChain = useMemo<FormattedUserFile[]>(
      () => (cascadeAncestor ? [cascadeAncestor] : []),
      [cascadeAncestor],
    );

    /**
     * Cascade-aware toggle for top-level rows. Branches by why the row
     * currently renders checked:
     *   - "direct": row itself is in selectedFiles → just remove it (and
     *     wipe any straggling individual descendant selections if it's
     *     a folder, so the visual is fully clean).
     *   - "cascade": an ancestor folder is selected and this row is
     *     visually checked through that → split the ancestor out into
     *     its visible siblings minus the clicked path.
     *   - "none": fresh selection. Folders use `toggleFolderSelection`
     *     (subsumes existing descendants); files use
     *     `toggleFileSelection`.
     */
    const handleToggleTopLevelRow = useCallback(
      (file: FormattedUserFile) => {
        // Always annotate with the parent path of the row so the
        // selection identity is unambiguous downstream.
        const annotated: FormattedUserFile = {
          ...file,
          parentRelativePath: file.isFolder
            ? normalizedSubfolderPath
            : file.parentRelativePath,
        };
        const kind = classifyVisualSelection(annotated, cascadeAncestorChain);

        if (kind === "cascade" && cascadeAncestor) {
          // Replace the ancestor folder selection with the visible
          // siblings (other than the clicked row). Past this level we
          // can't enumerate descendants the user hasn't expanded, so
          // those branches stay collapsed under the ancestor's
          // disappearance — same trade-off as the console.
          const visibleAtThisLevel = visibleRows
            .map((row) => row.original)
            .filter((other) => {
              const sameLabel =
                (other.label ?? "") === (cascadeAncestor.label ?? "");
              return sameLabel;
            });
          removeFileFromSelection(cascadeAncestor);
          const siblings = visibleAtThisLevel
            .filter((other) => {
              if (other === file) return false;
              if (other.isFolder && file.isFolder) {
                return (
                  (other.actualFileName ?? other.name) !==
                  (file.actualFileName ?? file.name)
                );
              }
              return (
                (other.actualFileName ?? other.name) !==
                (file.actualFileName ?? file.name)
              );
            })
            .map((other) => ({
              ...other,
              parentRelativePath: other.isFolder
                ? normalizedSubfolderPath
                : other.parentRelativePath,
            }));
          addFilesToSelection(siblings);
          return;
        }

        if (kind === "direct") {
          removeFileFromSelection(annotated);
          if (annotated.isFolder) {
            clearAggregateSelection(annotated);
          }
          return;
        }

        if (annotated.isFolder) {
          clearAggregateSelection(annotated);
          toggleFolderSelection(annotated);
        } else {
          toggleFileSelection(annotated);
        }
      },
      [
        classifyVisualSelection,
        cascadeAncestor,
        cascadeAncestorChain,
        normalizedSubfolderPath,
        visibleRows,
        addFilesToSelection,
        removeFileFromSelection,
        clearAggregateSelection,
        toggleFolderSelection,
        toggleFileSelection,
      ],
    );

    // Latest-render snapshot for `DriveFileRow` (see the component's docs).
    // Reassigned every render, mirroring `cellCtxRef`.
    // Shift-click extends from the last Cmd/Ctrl-clicked row, over the
    // rows in the order they are shown.
    const selectionAnchorRef = useRef<string | null>(null);
    const annotateTopLevel = (file: FormattedUserFile): FormattedUserFile => ({
      ...file,
      parentRelativePath: file.isFolder ? normalizedSubfolderPath : file.parentRelativePath,
    });
    const modifierSelect = (file: FormattedUserFile, range: boolean) => {
      const annotated = annotateTopLevel(file);
      const key = selectionKey(annotated);
      if (range) {
        const rows = (visibleRows ?? []).map((row) => annotateTopLevel(row.original));
        selectAllFiles(rangeBetween(rows, selectionKey, selectionAnchorRef.current, key));
        return;
      }
      selectionAnchorRef.current = key;
      if (annotated.isFolder) toggleFolderSelection(annotated);
      else toggleFileSelection(annotated);
    };

    const rowCtx: DriveRowCtx = {
      localHandleContextMenu,
      handleToggleTopLevelRow,
      modifierSelect,
      clearModifierSelection: () => {
        selectionAnchorRef.current = null;
        if (!isSelectionMode && selectedFiles.length > 0) unselectAllFiles();
      },
      expandFolder: (file) => {
        const key = getFolderKey(file);
        setExpandedFolders((previous) => (previous[key] ? previous : { ...previous, [key]: true }));
      },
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
          <div
            ref={sentinelRef}
            className={cn("h-1 -mt-1", isSelectionMode && "mb-20")}
          />
        </div>

        {/* Selection action bar positioned above pagination */}
        {(isSelectionMode || selectedFiles.length > 0) && (
          <SelectionActionBar
            onDelete={handleDeleteSelectedFiles}
            isDeleting={isDeleting}
            basePath={normalizedSubfolderPath}
          />
        )}
        <TrashRequestRunner onTrash={runTrashRequest} />

        {dialogComponent}
      </div>
    );
  },
);

FilesTable.displayName = "FilesTable";

export default FilesTable;
