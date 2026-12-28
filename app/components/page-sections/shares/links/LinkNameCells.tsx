// The Name column of the Active Shares table, for a file link and a folder link.

import { Folder as FolderIcon } from "lucide-react";

import FolderShareScope from "@/app/(pages)/shares/FolderShareScope";
import {
  folderScopeIsName,
  folderShareRowPlan,
  OLD_LINK_BADGE,
  OLD_LINK_TOOLTIP,
} from "@/app/(pages)/shares/shareRowDisplay";
import type { FolderShareSummary, ShareSummary } from "@/app/lib/tauri/shares";
import { Icons } from "@/components/ui";
import MiddleTruncatedName from "@/components/ui/MiddleTruncatedName";

import { Badge } from "./LinkBadges";

export function ActiveNameCell({ row }: { row: ShareSummary }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <Icons.Link className="size-3.5 shrink-0 text-drive-accent" />
      <MiddleTruncatedName name={row.filename} textClassName="text-cell text-drive-text-body" />
    </div>
  );
}

/**
 * Name cell for a folder-share row: display name on top, the scope line
 * underneath (the shared subtree, "Whole drive", "Folder link", or "Uploaded
 * copy"; see `folderShareScope`), unless it is only the name again. Dead rows keep their name readable; the
 * dead state itself lives in the Expires column.
 */
export function FolderNameCell({ row }: { row: FolderShareSummary }) {
  const { canReshare } = folderShareRowPlan(row);
  return (
    <div className="flex min-w-0 items-center gap-2">
      <FolderIcon className="size-3.5 shrink-0 text-drive-accent" />
      <div className="flex min-w-0 flex-1 flex-col">
        <MiddleTruncatedName
          name={row.displayName}
          textClassName="text-cell text-drive-text-body"
          suffix={
            canReshare ? (
              <span className="ml-1.5" title={OLD_LINK_TOOLTIP}>
                <Badge tone="warning">{OLD_LINK_BADGE}</Badge>
              </span>
            ) : undefined
          }
        />
        {!folderScopeIsName(row) && <FolderShareScope row={row} />}
      </div>
    </div>
  );
}
