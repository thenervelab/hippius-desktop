// The Name column of the Active Shares table, for a file link and a folder link.

import { Folder as FolderIcon } from "lucide-react";

import FolderShareScope from "@/app/(pages)/shares/FolderShareScope";
import {
  folderShareRowPlan,
  OLD_LINK_BADGE,
  OLD_LINK_TOOLTIP,
} from "@/app/(pages)/shares/shareRowDisplay";
import type { FolderShareSummary, ShareSummary } from "@/app/lib/tauri/shares";
import { Icons } from "@/components/ui";
import MiddleTruncatedName from "@/components/ui/MiddleTruncatedName";

import { Badge } from "./LinkBadges";

export function ActiveNameCell({ row }: { row: ShareSummary }) {
  const expiresMs = row.expiresAt === null ? null : Date.parse(row.expiresAt);
  const expired =
    expiresMs !== null && !Number.isNaN(expiresMs) && expiresMs <= Date.now();

  return (
    <div className="flex items-center gap-2 min-w-0 max-w-[260px]">
      <Icons.Link className="size-3.5 shrink-0 text-primary-50" />
      <MiddleTruncatedName
        name={row.filename}
        textClassName="text-xs font-medium text-grey-20 dark:text-grey-dark-200"
        suffix={
          expired ? (
            <span className="ml-1.5">
              <Badge tone="muted">Expired</Badge>
            </span>
          ) : undefined
        }
      />
    </div>
  );
}

/**
 * Name cell for a folder-share row: display name on top, the scope line
 * underneath (the shared subtree, "Whole drive", "Folder link", or "Uploaded
 * copy"; see `folderShareScope`). Dead rows keep their name readable; the
 * dead state itself lives in the Expires column.
 */
export function FolderNameCell({ row }: { row: FolderShareSummary }) {
  const { canReshare } = folderShareRowPlan(row);
  return (
    <div className="flex items-center gap-2 min-w-0 max-w-[260px]">
      <FolderIcon className="size-3.5 shrink-0 text-primary-50" />
      <div className="flex min-w-0 flex-col">
        <MiddleTruncatedName
          name={row.displayName}
          textClassName="text-xs font-medium text-grey-20 dark:text-grey-dark-200"
          suffix={
            canReshare ? (
              <span className="ml-1.5" title={OLD_LINK_TOOLTIP}>
                <Badge tone="muted">{OLD_LINK_BADGE}</Badge>
              </span>
            ) : undefined
          }
        />
        <FolderShareScope row={row} />
      </div>
    </div>
  );
}
