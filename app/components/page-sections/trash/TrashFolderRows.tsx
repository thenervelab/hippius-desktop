"use client";

import React from "react";
import { useQuery } from "@tanstack/react-query";

import Skeleton from "@/components/ui/skeleton";
import {
  FILE_TABLE_CELL_CLASS,
  FILE_TABLE_META_TEXT_CLASS,
  FILE_TABLE_ROW_CLASS,
} from "@/components/page-sections/drive/files-table/fileTableStyles";
import { NameCellRail } from "@/components/page-sections/drive/files-table/FolderRail";
import { getFileIcon } from "@/lib/utils/fileTypeUtils";
import { getFileTypeFromExtension } from "@/app/lib/utils/getTileTypeFromExtension";
import { formatBytes } from "@/lib/utils/formatBytes";
import { cn } from "@/lib/utils";
import { listTrashItemFiles, type TrashRow } from "@/app/lib/tauri/trash";
import { TRASH_QUERY_KEY } from "@/app/lib/trash/queryKeys";
import { TRASH_COLUMNS, TRASH_COLUMN_ORDER } from "./trashColumns";

/** The query key of a folder's files: under Trash's, so a refresh of Trash drops it. */
export function trashItemFilesKey(accountId: string | null | undefined, row: Pick<TrashRow, "label" | "itemId">) {
  return [TRASH_QUERY_KEY, accountId, "item-files", row.label, row.itemId] as const;
}

/** "1 more file", "1,204 more files". */
export function moreFilesLabel(count: number): string {
  return count === 1 ? "1 more file" : `${count.toLocaleString("en-US")} more files`;
}

/**
 * One line under a folder: every column's cell, so the column lines carry on
 * and a column the panel hides is hidden here too. The name sits one step in
 * (`NameCellRail` level 1), its icon under the folder's name.
 */
function ChildRow({ children, size }: { children: React.ReactNode; size?: string }) {
  return (
    <tr data-testid="trash-folder-file" className={cn(FILE_TABLE_ROW_CLASS, "cursor-default")}>
      {TRASH_COLUMN_ORDER.map((id) => (
        <td
          key={id}
          className={cn(
            FILE_TABLE_CELL_CLASS,
            TRASH_COLUMNS[id].cell,
            id === "name" && "p-0",
            id === "row_actions" && "border-l-0",
          )}
        >
          {id === "name" ? (
            <NameCellRail level={1}>
              <div className="flex min-w-0 items-center gap-2">{children}</div>
            </NameCellRail>
          ) : id === "size" && size !== undefined ? (
            <div className={FILE_TABLE_META_TEXT_CLASS}>{size}</div>
          ) : null}
        </td>
      ))}
    </tr>
  );
}

function FileIcon({ name }: { name: string }) {
  const ext = name.includes(".") ? (name.split(".").pop() ?? null) : null;
  const { icon: Icon, color } = getFileIcon(getFileTypeFromExtension(ext) ?? undefined, false);
  return <Icon className={cn("size-4 shrink-0", color)} aria-hidden />;
}

/**
 * What a folder in Trash holds, as rows under its own: its first files with
 * where each sits inside the folder, then how many more there are. Read
 * only: a folder is restored or deleted forever as a whole, from its own
 * row. Rust lists them (`list_trash_item_files`).
 */
export default function TrashFolderRows({ row, accountId }: { row: TrashRow; accountId: string }) {
  const query = useQuery({
    queryKey: trashItemFilesKey(accountId, row),
    queryFn: () => listTrashItemFiles(accountId, row),
    staleTime: 30_000,
    retry: false,
  });

  if (query.isLoading) {
    return (
      <ChildRow>
        <span role="status" aria-label={`Loading what is in ${row.name}`} className="flex w-full">
          <Skeleton width="40%" height="0.5rem" className="animate-pulse rounded-full bg-drive-skeleton" />
        </span>
      </ChildRow>
    );
  }

  if (query.isError || !query.data) {
    return (
      <ChildRow>
        <span className={FILE_TABLE_META_TEXT_CLASS}>This folder&apos;s files couldn&apos;t be listed.</span>
        <button
          type="button"
          onClick={() => void query.refetch()}
          className="shrink-0 rounded text-body-04 font-medium text-drive-accent-link hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent"
        >
          Try again
        </button>
      </ChildRow>
    );
  }

  const { files, more } = query.data;
  if (files.length === 0) {
    return (
      <ChildRow>
        <span className={FILE_TABLE_META_TEXT_CLASS}>This folder is empty.</span>
      </ChildRow>
    );
  }
  const rest = Math.max(0, row.fileCount - files.length);

  return (
    <>
      {files.map((file) => (
        <ChildRow key={file.path} size={formatBytes(file.size)}>
          <FileIcon name={file.path} />
          <span className="min-w-0 truncate text-body-04 text-drive-text-body" title={file.path}>
            {file.path}
          </span>
        </ChildRow>
      ))}
      {(more || rest > 0) && (
        <ChildRow>
          <span className={FILE_TABLE_META_TEXT_CLASS}>{rest > 0 ? moreFilesLabel(rest) : "More files"}</span>
        </ChildRow>
      )}
    </>
  );
}
