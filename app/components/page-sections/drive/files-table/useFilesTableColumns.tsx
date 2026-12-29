import React, { useMemo, useRef } from "react";
import { useRouter } from "next/navigation";
import { createColumnHelper, type Row } from "@tanstack/react-table";

import type { ActionItem } from "@/app/components/ui/alt-table/TableActionMenu";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { sharesPageHref } from "@/app/lib/utils/sharesPageLink";
import { macosNameCmp } from "@/lib/utils/fileSort";
import { getFilePartsFromFileName } from "@/lib/utils/getFilePartsFromFileName";
import { getFileTypeFromExtension } from "@/lib/utils/getTileTypeFromExtension";

import { cn } from "@/lib/utils";

import { FILE_TABLE_META_COLOR } from "./fileTableStyles";
import { canExpandFolderRow } from "./folderExpansion";
import { NameCellExpander, NameCellRail } from "./FolderRail";
import NameCell from "./NameCell";
import RowActionMenu from "./RowActionMenu";
import { DateCell, LocationCell, RowMenuButton, SizeCell, typeLabel } from "./rowCells";
import UploaderCell from "./UploaderCell";

const columnHelper = createColumnHelper<FormattedUserFile>();

/** What the cells read at render time: see the ref below. */
export interface FilesTableCellCtx {
  files: FormattedUserFile[];
  getFolderKey: (file: FormattedUserFile, basePath?: string) => string;
  expandedFolders: Record<string, boolean>;
  drivePaths: Record<string, string>;
  enableFolderExpander: boolean;
  /** A folder is on the list: the names keep the chevron's rail (`listHasFolder`). */
  showRail: boolean;
  toggleFolderExpanded: (folderKey: string) => void;
  normalizedSubfolderPath: string;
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
  showUploadedBy,
  showLocation = false,
  cellCtx,
}: {
  showUploadedBy: boolean;
  /** Where each row lives, on a list that mixes drives (Starred). */
  showLocation?: boolean;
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

  // Stable columns: `showUploadedBy` and `showLocation` change STRUCTURE (the
  // Added by and Location columns), a rare switch where a one-off cell
  // remount is fine.
  return useMemo(() => {
    // Mirrors the row layout used by ExpandedFolderRows so top-level
    // and nested rows align icon-to-icon: a fixed-width rail slot (a
    // folder's chevron, a file's empty spacer) followed by the NameCell.
    // Runs at cell render time, so reading the ref here is always fresh.
    const renderNameCellWithExpander = (
      row: Row<FormattedUserFile>,
      children: React.ReactNode,
    ) => {
      const file = row.original;
      const {
        getFolderKey,
        expandedFolders,
        drivePaths,
        enableFolderExpander,
        toggleFolderExpanded,
        showRail,
      } = cellCtxRef.current;
      if (!showRail) return <NameCellRail showRail={false}>{children}</NameCellRail>;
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
        <NameCellRail
          rail={
            <NameCellExpander
              expanded={isExpanded}
              interactive={canExpand}
              isFolder={Boolean(file.isFolder)}
              name={file.actualFileName || file.name}
              onToggle={canExpand ? () => toggleFolderExpanded(folderKey) : undefined}
            />
          }
        >
          {children}
        </NameCellRail>
      );
    };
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
                <div className={cn("min-w-0 overflow-hidden whitespace-nowrap text-body-04", FILE_TABLE_META_COLOR)}>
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
    // Not a sort control, as on Drive web: a list that mixes drives is
    // ordered by name, size or date.
    const locationColumn = !showLocation
      ? []
      : [
          columnHelper.display({
            id: "location",
            header: "Location",
            enableSorting: false,
            cell: ({ row }) => <LocationCell file={row.original} />,
          }),
        ];
    return [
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
              // One way to open every file: the row says "open this file", the
              // viewer decides what draws it.
              onOpen={file.isFolder ? undefined : () => cellCtxRef.current.handleSetSelectedFile(file)}
              isFolder={file.isFolder}
              source={file.source}
              mainReqHash={file.mainReqHash}
              syncStatus={file.syncStatus}
              onManageShare={(ids) => router.push(sharesPageHref(ids))}
              file={file}
            />
          );

          return renderNameCellWithExpander(info.row, nameNode);
        },
      }),
      ...locationColumn,
      columnHelper.accessor("size", {
        header: "Size",
        enableSorting: true,
        id: "size",
        cell: ({ row }) => <SizeCell file={row.original} />,
      }),
      ...uploaderColumn,
      columnHelper.accessor("createdAt", {
        header: "Date Added",
        enableSorting: true,
        id: "date_uploaded",
        cell: ({ row }) => <DateCell file={row.original} />,
      }),
      // Not drawn: the icon says it. Here so the list can still be ordered by
      // it from the folder's menu ("Sort by").
      columnHelper.accessor(typeLabel, { header: "File Type", id: "type", enableSorting: true }),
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
            <div className="flex items-center justify-end">
              <RowActionMenu buildItems={buildMenuItems}>
                <RowMenuButton name={name} />
              </RowActionMenu>
            </div>
          );
        },
      }),
    ];
    // Everything volatile is read through cellCtxRef at render time (see
    // the comment above) — adding it here would defeat the stable cell
    // identity this memo exists to provide.
  }, [showUploadedBy, showLocation, cellCtxRef, router]);
}
