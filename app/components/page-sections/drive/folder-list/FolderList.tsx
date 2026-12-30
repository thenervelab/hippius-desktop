"use client";

import React, { useEffect, useState } from "react";

import { Icons } from "@/components/ui";
import { Button } from "@/components/ui/button";
import type { ActionItem } from "@/components/ui/alt-table/TableActionMenu";
// The files list's pager, NOT `alt-table`'s. That one styles its page
// buttons with `bg-grey-90` and no `dark:` variant, so on a dark drive list
// they rendered as near-white pills. This one is written for both themes,
// and `pageSize`/`setPageSize` are optional, so it drops in unchanged.
import { Pagination } from "@/components/ui/table";
import {
  FOLDER_LIST_PAGE_SIZE,
  resolveFolderListPage,
} from "./folderListPaging";
import {
  isDriveShared,
  type DriveSharing,
} from "@/app/lib/hooks/useOwnedDriveSharing";
import type { DriveRole } from "@/app/lib/shared-drives/roles";
import PointerMenu from "@/app/components/ui/context-menu/PointerMenu";
import FolderRowSkeleton from "@/components/page-sections/settings/multi-folder-sync/FolderRowSkeleton";
import HostedRootNote from "@/components/page-sections/settings/multi-folder-sync/HostedRootNote";
import { formatBytes } from "@/lib/utils/formatBytes";
import { formatDate, formatDay } from "@/app/lib/utils/formatters/formatDate";
import { folderSyncState, syncedAgo } from "@/app/lib/sync/syncState";
import { useSyncStateReport } from "@/app/lib/sync/syncStateStore";
import { useMinuteClock } from "@/app/lib/hooks/useMinuteClock";

import { DriveStarMark } from "../StarMark";
import DriveListCard from "./DriveListCard";
import DriveRow, { DriveRowFacts, fileCountLabel } from "./DriveRow";
import { OwnerChip, PresenceMark, SharedMark, SyncStateMark } from "./driveRowMarks";
import { folderRowLabel, isCloudOnly, type FolderRow } from "./folderRows";

export interface FolderListProps {
  rows: FolderRow[];
  isLoading?: boolean;
  /** Card heading. */
  label?: string;
  /** Rendered to the right of the heading (e.g. the Sync a folder button). */
  headerAction?: React.ReactNode;
  /** Opening a folder — a click anywhere on the row that is not the menu. */
  onOpenRow?: (row: FolderRow) => void;
  /** Menu contents, composed by the caller so the gating rules stay put. */
  buildActions?: (row: FolderRow) => ActionItem[];
  /** Shown when there are no folders at all. */
  emptyState?: React.ReactNode;
  /**
   * The list could not be read and nothing is known: says so in place of
   * `emptyState`, which would claim there are no drives, and tries again.
   */
  onRetry?: () => void;
  /**
   * Role per local drive label, for drives shared with this account.
   *
   * Optional and joined by label: rows come from `sync_paths` and roles from
   * the membership listing, so a row can render before its role arrives. A
   * missing entry shows the shared badge without a role rather than guessing.
   */
  rolesByLabel?: ReadonlyMap<string, DriveRole>;
  /**
   * How many people each OWN drive has been shared with, by local label.
   *
   * Absent means "not known yet", which shows no badge — an own drive with
   * nothing known about it must not read as private when it might not be.
   */
  sharingByLabel?: ReadonlyMap<string, DriveSharing>;
  /**
   * Open the sharing surface for a drive. Rendered inline on a drive that has
   * members, where managing who can see it is the likely next action.
   */
  onManageAccess?: (row: FolderRow) => void;
  /**
   * Drives per page. The list is paged so an account with twenty drives does
   * not push whatever sits below it (the fresh account's plans, the Shared
   * Drives page's second card) off the bottom of a surface nobody scrolls.
   */
  pageSize?: number;
  /**
   * Mark this account's OWN drives with an "Owner" chip. For a list that
   * mixes nothing but shared drives (the Shared Drives page), where who owns
   * a drive is the first thing to read; on the drive page every unmarked
   * drive is the reader's own, so it stays off.
   */
  markOwned?: boolean;
  /**
   * Only the rows: no card, no heading and no pager. For a list the page
   * frames and pages itself (the Shared Drives page, where these rows share
   * one list and one pager with the drives shared with you), so it passes
   * just the page's rows.
   */
  bare?: boolean;
}

/**
 * Every folder on the account, in one list. Where each one is rides on its
 * row: a blue folder with its sync state and its path for one on this
 * computer, a grey one with a cloud mark for one that is only on the server.
 *
 * The action menu is composed by the caller rather than here, because what
 * a row can do depends on rules that already live elsewhere (member-drive
 * gating, selective sync, delete-from-server). Rebuilding them here would
 * be a second copy that drifts.
 */
const FolderList: React.FC<FolderListProps> = ({
  rows,
  isLoading = false,
  label = "Your folders",
  headerAction,
  onOpenRow,
  buildActions,
  emptyState,
  onRetry,
  rolesByLabel,
  sharingByLabel,
  onManageAccess,
  pageSize = FOLDER_LIST_PAGE_SIZE,
  markOwned = false,
  bare = false,
}) => {
  const syncReport = useSyncStateReport();
  // "Synced 2 min ago" moves on by itself.
  const now = useMinuteClock();
  // Right-click opens the SAME menu as the three dots. The sectioned list
  // it replaced offered both, and they were built from one resolver so
  // they could not drift — keeping that here rather than giving the two
  // affordances separate item lists.
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    row: FolderRow;
  } | null>(null);

  const [page, setPage] = useState(1);
  // Clamped rather than trusted: removing the last drive on the last page
  // leaves this index past the end, which would render an empty list under a
  // pager still claiming there are drives.
  const pageView = resolveFolderListPage({
    total: rows.length,
    page,
    // Bare rows are already the page the caller chose.
    pageSize: bare ? Math.max(1, rows.length) : pageSize,
  });
  const visibleRows = rows.slice(pageView.start, pageView.end);
  // The view is already clamped; this keeps the state with it, so a drive
  // coming back later does not jump the list to a page nobody asked for.
  // Not while loading: an empty list mid-load is not drives going away.
  const shownPage = pageView.page;
  useEffect(() => {
    if (!isLoading && shownPage !== page) setPage(shownPage);
  }, [isLoading, shownPage, page]);

  const rowProps = (row: FolderRow) => {
    const { local } = row;
    const driveLabel = folderRowLabel(row);
    const role = rolesByLabel?.get(driveLabel);
    const sharing = sharingByLabel?.get(driveLabel);
    // A shared drive's most likely next action is deciding who has it, so it
    // gets a control of its own: on an own drive that has been shared, and on
    // somebody else's this account manages. A Viewer or Editor gets the role
    // chip and nothing to press.
    const canManageAccess = row.ownerSs58 ? role === "manager" : isDriveShared(sharing);
    // Rust's sync state for a drive synced here: its pill and "Synced 2 min ago".
    const folder = local ? folderSyncState(syncReport, local.id) : undefined;
    return {
      name: row.folderName,
      onThisComputer: !isCloudOnly(row.presence),
      marks: (
        <>
          <DriveStarMark label={driveLabel} />
          <SyncStateMark row={row} folder={folder} />
          <PresenceMark row={row} />
          {markOwned && !row.ownerSs58 && <OwnerChip />}
          <SharedMark row={row} role={role} sharing={sharing} />
        </>
      ),
      facts: (
        <DriveRowFacts
          size={row.totalBytes ? { text: formatBytes(row.totalBytes) } : undefined}
          files={row.fileCount ? { text: fileCountLabel(row.fileCount) } : undefined}
          date={
            folder?.lastSyncedAt
              ? { text: syncedAgo(folder.lastSyncedAt, now, formatDay) }
              : row.lastModified > 0
                ? { text: formatDate(new Date(row.lastModified)) }
                : undefined
          }
        />
      ),
      detail: local?.localPath ? (
        <span className="truncate" title={local.localPath}>
          {local.localPath}
        </span>
      ) : undefined,
      notes:
        local?.hostedBy || (row.status === "error" && local?.errorMessage) ? (
          <>
            {local?.hostedBy && <HostedRootNote host={local.hostedBy} />}
            {row.status === "error" && local?.errorMessage && (
              <p className="text-body-04 text-drive-danger">{local.errorMessage}</p>
            )}
          </>
        ) : undefined,
      action:
        onManageAccess && canManageAccess ? (
          <Button variant="secondary" size="mini" onClick={() => onManageAccess(row)}>
            Manage access
          </Button>
        ) : undefined,
    };
  };

  const body = (
    <>
      {isLoading ? (
        <div className="flex flex-col">
          {/* Five, not three: three left a short stub of a card that read as
              "you have three folders" mid-load and then jumped. Five fills
              the space a typical list occupies, so the swap to real rows is
              a fill rather than a resize. */}
          {[0, 1, 2, 3, 4].map((i) => (
            <FolderRowSkeleton key={i} hasStatusBadge />
          ))}
        </div>
      ) : rows.length === 0 && onRetry ? (
        <div role="alert" className="flex flex-col items-center gap-3 px-4 py-12 text-center">
          <p className="text-body-03 text-drive-text">Couldn&apos;t load your drives right now.</p>
          <Button variant="secondary" size="mini" onClick={onRetry}>
            Try again
          </Button>
        </div>
      ) : rows.length === 0 ? (
        <div className="px-3 py-6">{emptyState}</div>
      ) : (
        <div className="flex flex-col">
          {visibleRows.map((row) => (
            <DriveRow
              key={`${row.presence}:${row.id}`}
              {...rowProps(row)}
              menuItems={buildActions?.(row)}
              onOpen={onOpenRow ? () => onOpenRow(row) : undefined}
              onContextMenu={(e) => {
                if (!buildActions) return;
                e.preventDefault();
                setContextMenu({ x: e.clientX, y: e.clientY, row });
              }}
            />
          ))}
          {/* Only once the list outgrows a page: a pager that can only say
              "1 of 1" is a control with nothing to do. */}
          {pageView.showPager && (
            <div className="border-t border-drive-border px-3 py-2.5">
              <Pagination
                currentPage={pageView.page}
                totalPages={pageView.totalPages}
                setPage={setPage}
              />
            </div>
          )}
        </div>
      )}
      {contextMenu && buildActions && (
        <PointerMenu
          x={contextMenu.x}
          y={contextMenu.y}
          label={`Actions for ${contextMenu.row.folderName}`}
          items={buildActions(contextMenu.row)}
          onClose={() => setContextMenu(null)}
        />
      )}
    </>
  );

  if (bare) return body;

  return (
    <DriveListCard
      label={label}
      icon={<Icons.Folder className="size-[18px]" />}
      headerAction={headerAction}
    >
      {body}
    </DriveListCard>
  );
};

export default FolderList;
