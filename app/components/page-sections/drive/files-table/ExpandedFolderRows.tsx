"use client";

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { cn } from "@/lib/utils";
import { getFilePartsFromFileName } from "@/lib/utils/getFilePartsFromFileName";
import { getFileTypeFromExtension } from "@/lib/utils/getTileTypeFromExtension";
import { useRouter } from "next/navigation";
import { useInfiniteScroll } from "@/lib/hooks/use-infinite-scroll";
import { useNestedFolderListing } from "@/app/lib/hooks/use-nested-folder-listing";
import { expandedFolderPath, resolveFolderExpansion } from "./folderExpansion";
import { FILES_MUTATED_EVENT } from "@/app/lib/utils/fileMutationEvents";
import { useAtomValue } from "jotai";
import {
  pendingRemovalsAtom,
  useRemovalClock,
  withoutPendingRemovals,
} from "@/app/lib/drive/pendingRemovals";
import { driveRelativePathFor } from "@/app/lib/utils/driveRelativePath";
import { isLoadError } from "@/lib/utils/errorUtils";
import { useFileSelection } from "@/app/contexts/FileSelectionContext";
import { useFolderAggregateSelection } from "@/app/lib/hooks/use-folder-aggregate-selection";
import TableActionMenu, {
  type ActionItem,
} from "@/app/components/ui/alt-table/TableActionMenu";
import FileCheckbox from "./FileCheckbox";
import { NameCellExpander, NameCellRail, RailCheckbox } from "./FolderRail";
import NameCell from "./NameCell";
import UploaderCell from "./UploaderCell";
import { PreviewTrigger } from "@/app/components/page-sections/drive/file-preview";
import { isPreviewableFileName } from "@/app/lib/utils/filePreviewType";
import { sharesPageHref } from "@/app/lib/utils/sharesPageLink";
import { FolderRowsSkeleton } from "./FilesTableSkeleton";
import { DateCell, RowMenuButton, SizeCell, typeLabel } from "./rowCells";
import type { FileTableColumnId } from "./useColumnWidths";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { preserveClosestScrollPosition } from "./preserveClosestScrollPosition";
import MoveTr from "../move/MoveTr";
import MoveDropTr from "../move/MoveDropTr";
import {
  FILE_TABLE_CELL_CLASS,
  FILE_TABLE_META_TEXT_CLASS,
  FILE_TABLE_ROW_CLASS,
  FILE_TABLE_ROW_ERROR_CLASS,
  FILE_TABLE_ROW_SELECTED_CLASS,
  FILE_TABLE_STRIPE_CLASS,
} from "./fileTableStyles";

const TIME_BEFORE_ERR = 30 * 60 * 1000;
const MAX_INLINE_DEPTH = 8;
// Minimum time the inner-folder skeleton stays visible. Cached listings can
// resolve in <50ms, which produces a jarring flash; clamping to this lower
// bound makes the expand feel intentional. Tweak as needed.
const MIN_SKELETON_DURATION_MS = 200;
// The same cells as the rows above (`DriveFileRow`).
const BASE_CELL_CLASS = cn(FILE_TABLE_CELL_CLASS, "overflow-hidden");

const resolveRelativePath = (basePath: string, entryName: string) => {
  const normalizedName = entryName.replace(/^\/+|\/+$/g, "");
  if (!basePath) return normalizedName;
  if (
    normalizedName === basePath ||
    normalizedName.startsWith(`${basePath}/`)
  ) {
    return normalizedName;
  }
  if (normalizedName.includes("/")) return normalizedName;
  return `${basePath}/${normalizedName}`;
};

export interface ExpandedFolderRowsProps {
  folder: FormattedUserFile;
  accountId: string | null | undefined;
  syncPath: string | null | undefined;
  label?: string;
  baseSubfolderPath?: string | null;
  depth?: number;
  /** Canonical column order — used to decide which leading rail cells
   *  to render so the row lines up with the outer table's colgroup. */
  orderedColumnIds: readonly FileTableColumnId[];
  createTableItems: (
    file: FormattedUserFile,
    fileType: string | null,
    canPreview?: boolean,
    folderExpansion?: { expanded: boolean; onToggle: () => void },
    parentSubFolderPath?: string,
    previewSiblings?: FormattedUserFile[],
  ) => ActionItem[];
  /** `previewSiblings` is this folder's full (sorted) listing — the viewer
   *  scopes its thumbnail rail and prev/next to it, so opening a file from
   *  an expanded subtree navigates within that folder, not within the
   *  page's top-level rows. */
  onSelectFile: (
    file: FormattedUserFile,
    previewSiblings?: FormattedUserFile[],
  ) => void;
  onRowContextMenu?: (
    event: React.MouseEvent,
    file: FormattedUserFile,
    previewSiblings?: FormattedUserFile[],
  ) => void;
  /** Invoked when a folder click should escape inline expansion and
   *  navigate via the URL (depth overflow, or future opt-outs). The
   *  second arg is the parent folder's path inside the sync drive so
   *  callers can build the correct deep-link URL — the previous
   *  signature dropped this and produced URLs missing intermediate
   *  segments. */
  onOpenFolder?: (
    folder: FormattedUserFile,
    parentSubFolderPath: string,
  ) => void;
  sortBy?: "name" | "size" | "date_uploaded" | "type";
  sortDir?: "asc" | "desc";
  /**
   * Chain of folder rows that are currently selected and lie strictly
   * above this rendering context. When non-empty, every visible row at
   * this depth visually cascades-selected (the topmost ancestor is
   * checked, so the user "sees" the selection flow downward). The
   * parent passes its own row appended when it is itself selected.
   */
  ancestorChain?: FormattedUserFile[];
  /**
   * Bridge to FilesTable's deletion tracker. Same shape as the
   * `isItemDeleting` helper there — accepts the row and its parent
   * relative path, returns true while the delete IPC is in flight.
   */
  isItemDeleting?: (file: FormattedUserFile, parentPath: string) => boolean;
  /**
   * Show the Added by column. Must match the outer table's colgroup —
   * nested rows are flat `<tr>` siblings in the same `<tbody>`.
   */
  showUploadedBy?: boolean;
  driveOwnerSs58?: string;
  driveOwnerName?: string;
}

/**
 * Holds `showSkeleton` true for at least `minDurationMs` once a load
 * starts, even when the upstream `isLoading` flips back to false sooner
 * (cached react-query hits, in-memory listings, etc.). Returns the
 * delayed flag the caller should render against.
 *
 * If the real load takes longer than `minDurationMs`, the flag tracks
 * `isLoading` directly — the minimum is a floor, not a fixed duration.
 */
const useMinimumLoadingTime = (
  isLoading: boolean,
  minDurationMs: number,
): boolean => {
  const [showSkeleton, setShowSkeleton] = useState(isLoading);
  const startedAtRef = useRef<number | null>(
    isLoading ? performance.now() : null,
  );

  useEffect(() => {
    if (isLoading) {
      // Re-entering the loading state — reset the floor timer.
      startedAtRef.current = performance.now();
      setShowSkeleton(true);
      return;
    }

    const startedAt = startedAtRef.current;
    if (startedAt == null) {
      setShowSkeleton(false);
      return;
    }

    const elapsed = performance.now() - startedAt;
    if (elapsed >= minDurationMs) {
      startedAtRef.current = null;
      setShowSkeleton(false);
      return;
    }

    const remaining = minDurationMs - elapsed;
    const timeout = setTimeout(() => {
      startedAtRef.current = null;
      setShowSkeleton(false);
    }, remaining);
    return () => clearTimeout(timeout);
  }, [isLoading, minDurationMs]);

  return showSkeleton;
};

/**
 * Renders the contents of an expanded folder as a flat sequence of
 * `<tr>` elements **directly inside the outer table's `<tbody>`**.
 *
 * Why no inner `<table>`? Nesting tables (even with matching `<colgroup>`
 * percentages) leaves each level computing its own column widths
 * against its own container width, and sub-pixel rounding drifts
 * progressively with depth. Rendering child rows as direct siblings of
 * the parent row in the same table means the browser's table-layout
 * algorithm sizes every cell against the same `<colgroup>`, so vertical
 * column borders line up exactly regardless of nesting depth.
 *
 * Nested expansion recurses into this same component, again returning
 * a flat `<>{rows}</>` so the recursion never re-introduces a nested
 * `<table>`.
 */
const ExpandedFolderRows: React.FC<ExpandedFolderRowsProps> = ({
  folder,
  accountId,
  syncPath,
  label,
  baseSubfolderPath = "",
  depth = 0,
  orderedColumnIds,
  createTableItems,
  onSelectFile,
  onRowContextMenu,
  onOpenFolder,
  sortBy,
  sortDir,
  ancestorChain = [],
  isItemDeleting,
  showUploadedBy = false,
  driveOwnerSs58,
  driveOwnerName,
}) => {
  const router = useRouter();
  const {
    isSelectionMode,
    toggleFileSelection,
    toggleFolderSelection,
    removeFileFromSelection,
    addFilesToSelection,
    selectedFiles,
    unselectAllFiles,
  } = useFileSelection();
  const {
    isVisuallySelected,
    classifyVisualSelection,
    clearAggregateSelection,
  } = useFolderAggregateSelection();
  const [expandedSubfolders, setExpandedSubfolders] = useState<
    Record<string, boolean>
  >({});

  const folderRelativePath = useMemo(
    () => expandedFolderPath(folder, baseSubfolderPath ?? ""),
    [baseSubfolderPath, folder],
  );

  const {
    enabled: listingEnabled,
    label: effectiveLabel,
    remote: isRemote,
  } = resolveFolderExpansion({
    accountId,
    source: folder.source,
    label,
    syncPath,
    relativePath: folderRelativePath,
    isDriveRoot: folder.isDriveRoot,
  });

  // Background-refresh the child rows when a sync cycle lands or an in-app
  // mutation (rename) changes names instantly — same pair of triggers as
  // DriveContainer's nested view. Without this, a row renamed inside an
  // open accordion kept its old name until collapse/re-expand.
  const [refreshKey, setRefreshKey] = useState(0);
  useEffect(() => {
    const bump = () => setRefreshKey((prev) => prev + 1);
    // A sync on this computer changes nothing in a folder listed from the
    // server, and each bump would read it from its first page again.
    if (!isRemote) window.addEventListener("sync_files_completed_changed", bump);
    window.addEventListener(FILES_MUTATED_EVENT, bump);
    return () => {
      window.removeEventListener("sync_files_completed_changed", bump);
      window.removeEventListener(FILES_MUTATED_EVENT, bump);
    };
  }, [isRemote]);

  const {
    data,
    isLoading,
    isRefreshing,
    refresh,
    error,
    hasMore: serverHasMore,
    loadMore: loadServerPage,
    isLoadingMore,
  } = useNestedFolderListing({
    accountId,
    syncPath,
    // A drive's own row lists the drive's root: no subfolder.
    subfolder: listingEnabled ? folderRelativePath || null : null,
    label: effectiveLabel ?? null,
    refreshKey,
    enabled: listingEnabled,
    // Without this the hook lists LOCAL disk, which a browsed drive has
    // none of, so an enabled listing would still come back empty.
    remote: isRemote,
  });

  const showLoadingSkeleton = useMinimumLoadingTime(
    isLoading,
    MIN_SKELETON_DURATION_MS,
  );

  // A row deleted or moved from inside an open folder leaves at once, as
  // on the level above (`pendingRemovals`).
  const pendingRemovals = useAtomValue(pendingRemovalsAtom);
  const removalNow = useRemovalClock(pendingRemovals);
  const shownRows = useMemo(
    () =>
      withoutPendingRemovals(
        data,
        pendingRemovals,
        (f) => ({ label: f.label, path: driveRelativePathFor(f, folderRelativePath) }),
        removalNow,
      ),
    [data, pendingRemovals, removalNow, folderRelativePath],
  );

  const sortedChildRows = useMemo(() => {
    if (!sortBy) return shownRows;
    const direction = sortDir === "asc" ? 1 : -1;
    return [...shownRows].sort((a, b) => {
      if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1;
      if (sortBy === "name") {
        return (a.name || "").localeCompare(b.name || "") * direction;
      }
      if (sortBy === "size") {
        return ((a.size ?? 0) - (b.size ?? 0)) * direction;
      }
      if (sortBy === "type") {
        return typeLabel(a).localeCompare(typeLabel(b)) * direction;
      }
      return (a.createdAt - b.createdAt) * direction;
    });
  }, [shownRows, sortBy, sortDir]);

  const {
    visibleData,
    hasMore: hasMoreHere,
    loadMore: revealMore,
  } = useInfiniteScroll(
    sortedChildRows,
    (f) => `${f.label ?? ""}::${f.actualFileName ?? f.arionHash}::${f.lastChargedAt}`
  );
  // First the rows in hand, then the server's next page: a long folder on a
  // drive that is not synced here used to stop at its first fifty files.
  const hasMore = hasMoreHere || serverHasMore;
  const loadMore = useCallback(() => {
    revealMore();
    if (!hasMoreHere) loadServerPage();
  }, [revealMore, hasMoreHere, loadServerPage]);

  // In the last row rather than in one of its own, which would count as a
  // stripe and turn the bands around in every row after it.
  const sentinelRef = useRef<HTMLSpanElement | null>(null);
  const shownCount = visibleData.length;
  useEffect(() => {
    if (!hasMore) return;
    const sentinel = sentinelRef.current;
    if (!sentinel) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          loadMore();
        }
      },
      { rootMargin: "200px", threshold: 0 },
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
    // `shownCount`: more rows move the sentinel to a new last one.
  }, [hasMore, loadMore, shownCount]);

  useEffect(() => {
    setExpandedSubfolders({});
  }, [folderRelativePath]);

  const columnCount = orderedColumnIds.length;

  // A folder's contents sit one level in from the folder itself.
  const level = depth + 1;

  const handleToggleSubfolder = useCallback(
    (childFile: FormattedUserFile, childPath: string) => {
      if (depth >= MAX_INLINE_DEPTH) {
        onOpenFolder?.(childFile, folderRelativePath);
        return;
      }
      setExpandedSubfolders((previous) => ({
        ...previous,
        [childPath]: !previous[childPath],
      }));
    },
    [depth, onOpenFolder, folderRelativePath],
  );

  // Single-row placeholder states (listing unavailable / folder empty): the
  // message where a name would be, and the other columns as real cells, so the
  // lines between them carry on through it.
  const renderMessageRow = (key: string, message: string, action?: React.ReactNode) => {
    // Trailing cells = all columns minus the name cell, matching the
    // size/date/type/actions a normal child row renders.
    const trailingCellCount = Math.max(columnCount - 1, 0);
    // A drop target for this folder, like every other row under it.
    return (
      <MoveDropTr
        folderPath={folderRelativePath}
        label={label}
        className={cn(
          // Same zebra striping (and border) a data row uses, so the
          // placeholder keeps the odd/even alternation instead of painting
          // a fixed colour that breaks the pattern. nth-child counts all
          // flat <tr> siblings in the shared tbody, so this lands on the
          // correct stripe for its position.
          "border-b-0",
          FILE_TABLE_STRIPE_CLASS,
        )}
      >
        <td className={cn(BASE_CELL_CLASS, "p-0 relative")}>
          <NameCellRail level={level}>
            <div className="flex min-w-0 items-center gap-2">
              <span className={FILE_TABLE_META_TEXT_CLASS}>{message}</span>
              {action}
            </div>
          </NameCellRail>
        </td>
        {Array.from({ length: trailingCellCount }).map((_, i) => (
          <td key={`${key}-fill-${i}`} className={BASE_CELL_CLASS} />
        ))}
      </MoveDropTr>
    );
  };

  if (!listingEnabled) {
    return renderMessageRow("unavailable", "Folder listing is unavailable.");
  }

  // "Could not be read" is never "is empty".
  const failed = !visibleData.length && Boolean(error);
  if (failed && !isRefreshing && !showLoadingSkeleton && isLoadError(true, error)) {
    return renderMessageRow(
      "failed",
      "Couldn't open this folder.",
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          refresh();
        }}
        className="shrink-0 rounded px-1 py-1 text-body-04 text-drive-accent-link hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40"
      >
        Try again
      </button>,
    );
  }

  if (showLoadingSkeleton || failed) {
    return (
      <FolderRowsSkeleton
        orderedColumnIds={orderedColumnIds}
        level={level}
        renderRow={({ key, className, children }) => (
          <MoveDropTr key={key} folderPath={folderRelativePath} label={label} className={className}>
            {children}
          </MoveDropTr>
        )}
      />
    );
  }

  if (!visibleData.length) {
    return renderMessageRow("empty", "This folder is empty.");
  }

  return (
    <>
      {visibleData.map((childFile, childIndex) => {
        const rowState: "success" | "pending" | "error" = childFile.tempData
          ? Date.now() - childFile.tempData.uploadTime > TIME_BEFORE_ERR
            ? "error"
            : "pending"
          : "success";

        const { fileFormat } = getFilePartsFromFileName(childFile.name);
        const fileType = getFileTypeFromExtension(fileFormat || null);
        // Annotate child row with its parent path so all selection /
        // deletion keys downstream are unambiguous.
        const annotatedChild: FormattedUserFile = {
          ...childFile,
          parentRelativePath: childFile.isFolder
            ? folderRelativePath
            : childFile.parentRelativePath,
        };
        const isDeleting = Boolean(
          isItemDeleting?.(childFile, folderRelativePath),
        );
        const isSelected = isVisuallySelected(annotatedChild, ancestorChain);
        const canSelect = childFile.isAssigned && !isDeleting;
        const isChildFolder = Boolean(childFile.isFolder);
        const childRelativePath = resolveRelativePath(
          folderRelativePath,
          childFile.actualFileName || childFile.name,
        );
        const isSubfolderExpanded =
          isChildFolder && Boolean(expandedSubfolders[childRelativePath]);

        // Cascade-aware toggle for nested rows. Same branching as the
        // top-level handler in FilesTable: cascade → split ancestor
        // into visible siblings; direct → remove (and wipe leaves on
        // folder deselect); none → fresh add via folder-or-file path.
        const handleToggleChild = () => {
          const kind = classifyVisualSelection(annotatedChild, ancestorChain);
          if (kind === "cascade" && ancestorChain.length > 0) {
            const topAncestor = ancestorChain[0];
            removeFileFromSelection(topAncestor);
            const siblings = visibleData
              .filter(
                (other) =>
                  (other.actualFileName ?? other.name) !==
                  (childFile.actualFileName ?? childFile.name),
              )
              .map((other) => ({
                ...other,
                parentRelativePath: other.isFolder
                  ? folderRelativePath
                  : other.parentRelativePath,
              }));
            addFilesToSelection(siblings);
            return;
          }
          if (kind === "direct") {
            removeFileFromSelection(annotatedChild);
            if (annotatedChild.isFolder) {
              clearAggregateSelection(annotatedChild);
            }
            return;
          }
          if (annotatedChild.isFolder) {
            clearAggregateSelection(annotatedChild);
            toggleFolderSelection(annotatedChild);
          } else {
            toggleFileSelection(annotatedChild);
          }
        };

        const nameNode = (
          <NameCell
            rawName={childFile.name}
            actualName={childFile.actualFileName}
            label={childFile.label}
            arionHash={childFile.arionHash}
            isAssigned={childFile.isAssigned}
            fileType={fileType || "document"}
            isPreviewable={!isSelectionMode}
            isFolder={childFile.isFolder}
            source={childFile.source}
            mainReqHash={childFile.mainReqHash}
            syncStatus={childFile.syncStatus}
            parentSubFolderPath={folderRelativePath}
            onManageShare={(ids) => router.push(sharesPageHref(ids))}
            file={childFile}
          />
        );

        // `sortedChildRows` is this folder's full listing: passing it keeps the
        // viewer's rail and prev/next scoped to the folder the file lives in
        // rather than the page's top-level rows.
        const nameContent =
          !isSelectionMode &&
          !childFile.isFolder &&
          isPreviewableFileName(childFile.name) ? (
            <PreviewTrigger
              onClick={() => onSelectFile(childFile, sortedChildRows)}
              className="min-w-0 px-0 py-0"
            >
              {nameNode}
            </PreviewTrigger>
          ) : (
            nameNode
          );

        const actionItems = createTableItems(
          childFile,
          fileType,
          true,
          // The checkbox has the chevron's place while selecting, so the menu
          // opens the folder in place instead.
          isSelectionMode && isChildFolder
            ? {
                expanded: isSubfolderExpanded,
                onToggle: () => handleToggleSubfolder(childFile, childRelativePath),
              }
            : undefined,
          folderRelativePath,
          sortedChildRows,
        );

        return (
          <React.Fragment
            key={`${folderRelativePath}-${childRelativePath}-${childFile.name}`}
          >
            <MoveTr
              file={annotatedChild}
              currentFolder={folderRelativePath}
              disabled={isDeleting}
              onHoverExpand={
                isChildFolder && !isSubfolderExpanded && depth < MAX_INLINE_DEPTH
                  ? () =>
                      setExpandedSubfolders((previous) => ({
                        ...previous,
                        [childRelativePath]: true,
                      }))
                  : undefined
              }
              className={cn(
                FILE_TABLE_ROW_CLASS,
                rowState === "pending" && "animate-pulse",
                rowState === "error" && FILE_TABLE_ROW_ERROR_CLASS,
                isDeleting &&
                  "opacity-50 cursor-not-allowed pointer-events-none",
                isSelectionMode && canSelect && "cursor-pointer",
                isSelected && canSelect && FILE_TABLE_ROW_SELECTED_CLASS,
                isSelectionMode &&
                  !canSelect &&
                  "opacity-50 cursor-not-allowed",
              )}
              onContextMenu={(event) => {
                if (isDeleting) return;
                // `annotatedChild`, not `childFile`: the context menu's share
                // and delete handlers resolve a folder row's path from
                // `parentRelativePath`, and the raw row carries only a
                // basename — which would target a same-named folder at the
                // drive root.
                onRowContextMenu?.(event, annotatedChild, sortedChildRows);
              }}
              onClickCapture={(event) => {
                if (isDeleting || isSelectionMode) return;
                if ((event.target as HTMLElement).closest(".action-menu-area")) return;
                // Cmd/Ctrl-click (or Shift) toggles the row without the
                // selection mode, before the name cell can open it.
                if (event.metaKey || event.ctrlKey || event.shiftKey) {
                  event.preventDefault();
                  event.stopPropagation();
                  if (canSelect) handleToggleChild();
                  return;
                }
                if (selectedFiles.length > 0) unselectAllFiles();
              }}
              onClick={(event) => {
                if (isDeleting) {
                  event.preventDefault();
                  event.stopPropagation();
                  return;
                }
                const target = event.target as HTMLElement;
                if (
                  target.closest(".action-menu-area") ||
                  target.closest('[role="checkbox"]') ||
                  target.closest(".checkbox-container") ||
                  target.closest(".folder-expander-area")
                ) {
                  return;
                }

                if (isSelectionMode && canSelect) {
                  event.preventDefault();
                  event.stopPropagation();
                  preserveClosestScrollPosition(target, handleToggleChild);
                }
              }}
            >
              <td className={cn(BASE_CELL_CLASS, "p-0 relative")}>
                <NameCellRail
                  level={level}
                  rail={
                    isSelectionMode ? (
                      <RailCheckbox>
                        <FileCheckbox
                          selected={isSelected}
                          onChange={handleToggleChild}
                          disabled={!canSelect}
                          ariaLabel={`Select ${childFile.name}`}
                        />
                      </RailCheckbox>
                    ) : (
                      <NameCellExpander
                        expanded={isSubfolderExpanded}
                        interactive
                        isFolder={isChildFolder}
                        onToggle={() => handleToggleSubfolder(childFile, childRelativePath)}
                      />
                    )
                  }
                >
                  {nameContent}
                </NameCellRail>
                {hasMore && childIndex === shownCount - 1 ? (
                  <span ref={sentinelRef} aria-hidden className="absolute bottom-0 left-0 size-px" />
                ) : null}
              </td>
              <td className={BASE_CELL_CLASS}>
                <SizeCell file={childFile} />
              </td>
              {showUploadedBy ? (
                <td className={BASE_CELL_CLASS}>
                  <UploaderCell
                    uploadedBy={childFile.uploadedBy}
                    uploadedByName={childFile.uploadedByName}
                    uploadedByEmail={childFile.uploadedByEmail}
                    isFolder={childFile.isFolder}
                    sessionSs58={accountId ?? undefined}
                    driveOwnerSs58={driveOwnerSs58}
                    driveOwnerName={driveOwnerName}
                  />
                </td>
              ) : null}
              <td className={cn(BASE_CELL_CLASS, "pr-0")}>
                <DateCell file={childFile} />
              </td>
              <td className={cn(BASE_CELL_CLASS, "p-0")}>
                <div className="flex items-center justify-end">
                  <TableActionMenu fileMenu dropdownTitle="" items={actionItems}>
                    <RowMenuButton name={childFile.name} />
                  </TableActionMenu>
                </div>
              </td>
            </MoveTr>

            {/* Recursive nested expansion — rendered as flat <tr> siblings
                in the same table, so column borders match every level. */}
            {isChildFolder && isSubfolderExpanded ? (
              <ExpandedFolderRows
                folder={childFile}
                accountId={accountId}
                syncPath={syncPath}
                label={label}
                baseSubfolderPath={folderRelativePath}
                depth={depth + 1}
                orderedColumnIds={orderedColumnIds}
                createTableItems={createTableItems}
                onSelectFile={onSelectFile}
                onRowContextMenu={onRowContextMenu}
                onOpenFolder={onOpenFolder}
                sortBy={sortBy}
                sortDir={sortDir}
                ancestorChain={
                  isSelected
                    ? [...ancestorChain, annotatedChild]
                    : ancestorChain
                }
                isItemDeleting={isItemDeleting}
                showUploadedBy={showUploadedBy}
                driveOwnerSs58={driveOwnerSs58}
                driveOwnerName={driveOwnerName}
              />
            ) : null}
          </React.Fragment>
        );
      })}

      {isLoadingMore ? <FolderRowsSkeleton orderedColumnIds={orderedColumnIds} level={level} rows={2} /> : null}
    </>
  );
};

export default ExpandedFolderRows;
