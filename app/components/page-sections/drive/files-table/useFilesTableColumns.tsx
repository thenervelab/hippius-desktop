import React, { useMemo, useRef } from "react";
import { useRouter } from "next/navigation";
import { createColumnHelper } from "@tanstack/react-table";
import { MoreVertical } from "lucide-react";

import { PreviewTrigger } from "@/app/components/page-sections/drive/file-preview";
import { FormattedTimestamp } from "@/app/components/ui";
import type { ActionItem } from "@/app/components/ui/alt-table/TableActionMenu";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { isPreviewableFileName } from "@/app/lib/utils/filePreviewType";
import { sharesPageHref } from "@/app/lib/utils/sharesPageLink";
import { Button } from "@/components/ui/button";
import { isKnownEmptyFolder } from "@/lib/utils/emptyFolder";
import { macosNameCmp } from "@/lib/utils/fileSort";
import { formatBytesFromBigInt } from "@/lib/utils/formatBytes";
import { getFilePartsFromFileName } from "@/lib/utils/getFilePartsFromFileName";
import {
  getFileTypeFromExtension,
  getFileTypeDisplayLabel,
} from "@/lib/utils/getTileTypeFromExtension";
import { omitsBilledSize } from "@/lib/utils/syncStatusDisplay";

import { SelectionColumn, SelectionHeaderColumn } from "../SelectionColumn";
import { FILE_TABLE_META_TEXT_CLASS } from "./fileTableStyles";
import { canExpandFolderRow } from "./folderExpansion";
import { NameCellExpander } from "./FolderRail";
import NameCell from "./NameCell";
import RowActionMenu from "./RowActionMenu";
import UploaderCell from "./UploaderCell";

const columnHelper = createColumnHelper<FormattedUserFile>();

/** What the cells read at render time: see the ref below. */
export interface FilesTableCellCtx {
  files: FormattedUserFile[];
  getFolderKey: (file: FormattedUserFile, basePath?: string) => string;
  expandedFolders: Record<string, boolean>;
  drivePaths: Record<string, string>;
  enableFolderExpander: boolean;
  toggleFolderExpanded: (folderKey: string) => void;
  hasAnyFolder: boolean;
  handleSetSelectedFile: (file: FormattedUserFile, previewSiblings?: FormattedUserFile[]) => void;
  createTableItems: (
    file: FormattedUserFile,
    fileType: string | null,
    canPreview?: boolean,
    folderExpansion?: { expanded: boolean; onToggle: () => void },
    parentSubFolderPath?: string,
    previewSiblings?: FormattedUserFile[],
  ) => ActionItem[];
  sessionSs58?: string;
  driveOwnerSs58?: string;
  driveOwnerName?: string;
}

export function useFilesTableColumns({
  isSelectionMode,
  showUploadedBy,
  cellCtx,
}: {
  isSelectionMode: boolean;
  showUploadedBy: boolean;
  cellCtx: FilesTableCellCtx;
}) {
  const router = useRouter();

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
  const cellCtxRef = useRef(cellCtx);
  cellCtxRef.current = cellCtx;

  // Stable columns: `isSelectionMode` / `showUploadedBy` change STRUCTURE
  // (add/remove selection or Added by) — rare explicit context switches
  // where a one-off cell remount is fine.
  return useMemo(() => {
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
            <div className={FILE_TABLE_META_TEXT_CLASS}>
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
                <div className={FILE_TABLE_META_TEXT_CLASS}>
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
  }, [isSelectionMode, showUploadedBy, cellCtxRef]);
}
