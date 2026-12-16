"use client";

import React from "react";
import { useQuery } from "@tanstack/react-query";

import * as TableModule from "@/app/components/ui/alt-table";
import Skeleton from "@/components/ui/skeleton";
import {
  FILE_TABLE_CELL_CLASS,
  FILE_TABLE_META_TEXT_CLASS,
  FILE_TABLE_ROW_CLASS,
} from "@/components/page-sections/drive/files-table/fileTableStyles";
import { getFileIcon } from "@/lib/utils/fileTypeUtils";
import { getFileTypeFromExtension } from "@/app/lib/utils/getTileTypeFromExtension";
import { formatBytes } from "@/lib/utils/formatBytes";
import { cn } from "@/lib/utils";
import { listTrashItemFiles, type TrashRow } from "@/app/lib/tauri/trash";
import { TRASH_QUERY_KEY } from "@/app/lib/trash/queryKeys";
import { NO_LINE_CLASS } from "./trashRows";

/** The query key of a folder's files: under Trash's, so a refresh of Trash drops it. */
export function trashItemFilesKey(accountId: string | null | undefined, row: Pick<TrashRow, "label" | "itemId">) {
  return [TRASH_QUERY_KEY, accountId, "item-files", row.label, row.itemId] as const;
}

/** "1 more file", "1,204 more files". */
export function moreFilesLabel(count: number): string {
  return count === 1 ? "1 more file" : `${count.toLocaleString("en-US")} more files`;
}

/** Past the folder's checkbox, chevron and icon, so its files sit under its name. */
const INDENT_PX = 60;

function ChildRow({ children, size }: { children: React.ReactNode; size?: string }) {
  return (
    <TableModule.Tr transparent data-testid="trash-folder-file" className={FILE_TABLE_ROW_CLASS}>
      <td className={FILE_TABLE_CELL_CLASS} />
      <td className={cn(FILE_TABLE_CELL_CLASS, "p-0", NO_LINE_CLASS)} colSpan={3}>
        <div className="flex min-w-0 items-center gap-1.5 pr-2" style={{ paddingLeft: INDENT_PX }}>
          {children}
        </div>
      </td>
      <td className={FILE_TABLE_CELL_CLASS}>
        {size !== undefined && <div className={FILE_TABLE_META_TEXT_CLASS}>{size}</div>}
      </td>
      <td className={FILE_TABLE_CELL_CLASS} />
    </TableModule.Tr>
  );
}

function FileIcon({ name }: { name: string }) {
  const ext = name.includes(".") ? (name.split(".").pop() ?? null) : null;
  const { icon: Icon, color } = getFileIcon(getFileTypeFromExtension(ext) ?? undefined, false);
  return <Icon className={cn("size-5 shrink-0", color)} aria-hidden />;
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
        <span role="status" aria-label={`Loading what is in ${row.name}`} className="flex w-full py-1">
          <Skeleton width="40%" height={12} className="rounded-full" />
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
          className="shrink-0 rounded text-body-03 font-medium text-drive-accent-link hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent"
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
          <span className="min-w-0 truncate text-body-04 text-drive-text" title={file.path}>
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
