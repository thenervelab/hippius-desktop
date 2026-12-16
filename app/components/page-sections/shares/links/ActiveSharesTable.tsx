"use client";

import React from "react";
import {
  createColumnHelper,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  type SortingState,
  useReactTable,
} from "@tanstack/react-table";
import { useAtomValue, useSetAtom } from "jotai";

import {
  activeShareRowId,
  folderShareRowPlan,
  type ActiveShareRow,
} from "@/app/(pages)/shares/shareRowDisplay";
import { pointOut } from "@/app/components/page-sections/drive/useDriveHighlight";
import {
  folderShareRevokeByHashEnabledAtom,
  shareInsightsEnabledAtom,
  shareListingCountsEnabledAtom,
} from "@/app/lib/global-atoms/sharesAtoms";
import type { FolderShareSummary, ShareTtl } from "@/app/lib/tauri/shares";
import { isFolderLinkPaused } from "@/app/lib/utils/folderLinkPause";
import { formatRelative } from "@/app/lib/utils/timeRelative";
import { InsightsButton } from "@/components/page-sections/drive/CaptureInsightsButton";
import {
  folderInsightsAtom,
  folderShareInsightsEnabledAtom,
  type FolderInsightsTarget,
} from "@/components/page-sections/shares/folder-insights/folderInsightsTarget";
import { Table, TableWrapper, THead, TBody, Tr, Th, Td } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { formatBytes } from "@/lib/utils/formatBytes";

import { Badge, PausedBadge } from "./LinkBadges";
import LinkCell from "./LinkCell";
import { ActiveNameCell, FolderNameCell } from "./LinkNameCells";
import { ActiveActionsCell, FolderActionsCell } from "./LinkRowActions";
import ListPager from "./ListPager";
import { SHARES_PAGE_SIZE, sortingResetsPage, useListPage } from "./useListPage";

const activeColumnHelper = createColumnHelper<ActiveShareRow>();

interface ActiveSharesTableProps {
  rows: ActiveShareRow[];
  onCopy: (url: string | null) => void;
  onRevoke: (kind: "file" | "folder", token: string) => void;
  onChangeExpiry: (token: string, ttl: ShareTtl) => void;
  onChangeFolderExpiry: (token: string, ttl: ShareTtl) => void;
  onReshareFolder: (tokenHash: string) => void;
  busyToken: string | null;
  /** Row ids from the drive's link badge. The first one on screen is
   *  pointed out once, so the file's link is found without hunting. */
  highlightedRowIds: ReadonlySet<string>;
}

/** Expiry sort rank shared by both kinds: never-expiring links sort after
 *  every dated one rather than collapsing to NaN. */
function expiryRank(expiresAt: string | null): number {
  return expiresAt === null ? Number.POSITIVE_INFINITY : Date.parse(expiresAt);
}

/** What the folder Insights panel needs from a folder link's row. */
function folderInsightsTarget(row: FolderShareSummary, insightsOn: boolean | null | undefined): FolderInsightsTarget {
  return {
    tokenHash: row.tokenHash,
    name: row.displayName,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    revoked: row.revokedAt !== null,
    paused: isFolderLinkPaused(row),
    held: row.held === true,
    insightsOn: insightsOn ?? null,
  };
}

export default function ActiveSharesTable({
  rows,
  onCopy,
  onRevoke,
  onChangeExpiry,
  onChangeFolderExpiry,
  onReshareFolder,
  busyToken,
  highlightedRowIds,
}: ActiveSharesTableProps) {
  const [sorting, setSorting] = React.useState<SortingState>([]);
  const { view, setPage } = useListPage(rows.length);
  const scrollerRef = React.useRef<HTMLDivElement>(null);

  // A server can carry folder shares without the by-hash pair, so this is a
  // separate flag. Unfetched capabilities read as false, which keeps the
  // controls disabled until the answer is known rather than the reverse.
  const revokeByHashEnabled = useAtomValue(folderShareRevokeByHashEnabledAtom);
  // The Insights button column, and Views and Comments once the listing
  // carries them (console parity).
  const insightsEnabled = useAtomValue(shareInsightsEnabledAtom);
  const listingCounts = useAtomValue(shareListingCountsEnabledAtom) && insightsEnabled;
  const folderInsightsEnabled = useAtomValue(folderShareInsightsEnabledAtom);
  const openFolderInsights = useSetAtom(folderInsightsAtom);

  const columns = React.useMemo(
    () => [
      activeColumnHelper.accessor(
        (row) => (row.kind === "file" ? row.file.filename : row.folder.displayName),
        {
          id: "name",
          header: "Name",
          enableSorting: true,
          cell: (info) => {
            const row = info.row.original;
            return row.kind === "file" ? (
              <ActiveNameCell row={row.file} />
            ) : (
              <FolderNameCell row={row.folder} />
            );
          },
        },
      ),
      activeColumnHelper.display({
        id: "link",
        header: "Link",
        enableSorting: false,
        cell: ({ row }) => {
          const original = row.original;
          if (original.kind === "file") {
            return <LinkCell shareUrl={original.file.shareUrl} />;
          }
          // A dead folder link must not be handed out even when this device
          // could still rebuild its URL, so the cell collapses to a dash.
          const plan = folderShareRowPlan(original.folder);
          if (plan.state !== "live") {
            return (
              <span className="text-xs text-grey-50 dark:text-grey-dark-600">—</span>
            );
          }
          return <LinkCell shareUrl={original.folder.shareUrl} />;
        },
      }),
      ...(insightsEnabled
        ? [
            activeColumnHelper.display({
              id: "insights",
              header: "Insights",
              enableSorting: false,
              cell: ({ row }) => {
                const original = row.original;
                if (original.kind === "file") {
                  return <InsightsButton share={original.file} fileName={original.file.filename} showCount={!listingCounts} />;
                }
                if (!folderInsightsEnabled) return null;
                return (
                  <InsightsButton
                    share={{ shareToken: "", insightsOn: original.insightsOn ?? undefined }}
                    fileName={original.folder.displayName}
                    onOpen={() => openFolderInsights(folderInsightsTarget(original.folder, original.insightsOn))}
                  />
                );
              },
            }),
          ]
        : []),
      ...(listingCounts
        ? (["views", "comments"] as const).map((which) =>
            activeColumnHelper.accessor((row) => (row.kind === "file" ? (row.file[which] ?? -1) : -2), {
              id: which,
              header: which === "views" ? "Views" : "Comments",
              enableSorting: true,
              cell: (info) => {
                const row = info.row.original;
                if (row.kind !== "file") return null;
                const n = row.file[which];
                return typeof n === "number" ? (
                  <span className="font-medium tabular-nums text-grey-20 dark:text-grey-dark-200">{n}</span>
                ) : (
                  <span className="text-grey-50 dark:text-grey-dark-600">None</span>
                );
              },
            }),
          )
        : []),
      activeColumnHelper.accessor(
        (row) => (row.kind === "file" ? row.file.plaintextSize : -1),
        {
          id: "size",
          header: "Size",
          enableSorting: true,
          cell: (info) => {
            const row = info.row.original;
            return (
              <span className="font-medium text-grey-20 dark:text-grey-dark-200">
                {/* A live folder share has no fixed size — it exposes the
                    folder's CURRENT contents — so the cell doubles as the
                    kind marker (console parity). */}
                {row.kind === "file" ? formatBytes(row.file.plaintextSize) : "Folder"}
              </span>
            );
          },
        },
      ),
      activeColumnHelper.accessor(
        (row) => Date.parse(row.kind === "file" ? row.file.createdAt : row.folder.createdAt),
        {
          id: "created",
          header: "Created",
          enableSorting: true,
          cell: (info) => {
            const row = info.row.original;
            const createdAt = row.kind === "file" ? row.file.createdAt : row.folder.createdAt;
            return (
              <span className="font-medium text-grey-20 dark:text-grey-dark-200">
                {formatRelative(createdAt)}
              </span>
            );
          },
        },
      ),
      activeColumnHelper.accessor(
        (row) => expiryRank(row.kind === "file" ? row.file.expiresAt : row.folder.expiresAt),
        {
          id: "endsAt",
          header: "Expires",
          enableSorting: true,
          cell: (info) => {
            const row = info.row.original;
            if (row.kind === "folder") {
              const plan = folderShareRowPlan(row.folder);
              if (plan.state === "revoked") {
                return <Badge tone="error">Revoked</Badge>;
              }
              if (isFolderLinkPaused(row.folder)) {
                return <PausedBadge row={row.folder} />;
              }
              if (plan.state === "expired") {
                return <span className="font-medium text-error-50">Expired</span>;
              }
              return (
                <span className="font-medium text-grey-20 dark:text-grey-dark-200">
                  {row.folder.expiresAt === null
                    ? "Never"
                    : formatRelative(row.folder.expiresAt)}
                </span>
              );
            }
            const original = row.file.expiresAt;
            if (original === null) {
              return (
                <span className="font-medium text-grey-20 dark:text-grey-dark-200">
                  Never
                </span>
              );
            }
            const ms = Date.parse(original);
            const expired = !Number.isNaN(ms) && ms <= Date.now();
            return (
              <span className={cn("font-medium", expired ? "text-error-50" : "text-grey-20 dark:text-grey-dark-200")}>
                {expired ? "Expired" : formatRelative(original)}
              </span>
            );
          },
        },
      ),
      activeColumnHelper.display({
        id: "actions",
        header: "",
        enableSorting: false,
        cell: ({ row }) => {
          const original = row.original;
          if (original.kind === "file") {
            return (
              <ActiveActionsCell
                row={original.file}
                onCopy={onCopy}
                onRevoke={(token) => onRevoke("file", token)}
                onChangeExpiry={onChangeExpiry}
                isBusy={original.file.shareToken === busyToken}
              />
            );
          }
          return (
            <FolderActionsCell
              row={original.folder}
              onCopy={onCopy}
              onRevoke={(tokenHash) => onRevoke("folder", tokenHash)}
              onChangeExpiry={onChangeFolderExpiry}
              onReshare={onReshareFolder}
              canActByHash={revokeByHashEnabled}
              isBusy={original.folder.tokenHash === busyToken}
              onViewInsights={
                folderInsightsEnabled
                  ? () => openFolderInsights(folderInsightsTarget(original.folder, original.insightsOn))
                  : undefined
              }
            />
          );
        },
      }),
    ],
    [
      onCopy,
      onRevoke,
      onChangeExpiry,
      onChangeFolderExpiry,
      onReshareFolder,
      busyToken,
      revokeByHashEnabled,
      insightsEnabled,
      listingCounts,
      folderInsightsEnabled,
      openFolderInsights,
    ],
  );

  const table = useReactTable({
    data: rows,
    columns,
    state: { sorting, pagination: { pageIndex: view.page - 1, pageSize: SHARES_PAGE_SIZE } },
    onSortingChange: sortingResetsPage(setSorting, setPage),
    // The page is ours (`useListPage`); the listing polls, and a reset on
    // every new data array would bounce the reader back to page 1.
    autoResetPageIndex: false,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    getRowId: activeShareRowId,
  });

  // The row the drive's link badge pointed at may sit on a later page: open
  // that page once, then point the row out there.
  const highlightIndex = table
    .getSortedRowModel()
    .rows.findIndex((row) => highlightedRowIds.has(row.id));
  const openedHighlightPage = React.useRef(false);
  React.useEffect(() => {
    if (highlightIndex < 0 || openedHighlightPage.current) return;
    openedHighlightPage.current = true;
    setPage(Math.floor(highlightIndex / SHARES_PAGE_SIZE) + 1);
  }, [highlightIndex, setPage]);

  // Point the row out the way Drive's "Show in folder" does (scroll to it,
  // a highlight that fades) once it has rendered. Keyed on the boolean, not
  // the rows: the listing refetches every few seconds and must not pull the
  // page back after the user has scrolled away.
  const highlightOnPage = table
    .getRowModel()
    .rows.some((row) => highlightedRowIds.has(row.id));
  React.useEffect(() => {
    if (!highlightOnPage) return;
    const row = scrollerRef.current?.querySelector<HTMLElement>(
      "[data-share-highlight-target]",
    );
    return row ? pointOut(row) : undefined;
  }, [highlightOnPage]);

  return (
    <TableWrapper className="border-0 shadow-none bg-transparent dark:bg-transparent dark:border-0 dark:shadow-none rounded-none">
      <div ref={scrollerRef} className="overflow-x-auto custom-scrollbar-thin">
        <Table className={insightsEnabled ? (listingCounts ? "min-w-[820px]" : "min-w-[680px]") : "min-w-[540px]"}>
          <THead>
            {table.getHeaderGroups().map((hg) => (
              <Tr key={hg.id}>
                {hg.headers.map((h) => (
                  <Th
                    key={h.id}
                    header={h}
                    className="bg-white dark:!bg-[#111111] !border-[#E3E3E3] dark:!border-[#313131]"
                    activeSortClassName="text-grey-10 dark:text-grey-light-100"
                  />
                ))}
              </Tr>
            ))}
          </THead>
          <TBody>
            {table.getRowModel().rows.map((row, position) => (
              <Tr
                key={row.id}
                data-share-highlight-target={
                  highlightedRowIds.has(row.id) || undefined
                }
                // The stripe is on the row, not its cells: the highlight
                // tint is the row's background image, which cell colours
                // would paint over. By its place on the page, not its place
                // in the listing, so sorting and paging keep the stripes.
                className={
                  position % 2 === 0
                    ? "bg-[#fbfbfb] dark:bg-[#161616]"
                    : "bg-[#f5f5f5] dark:bg-[#1e1e1e]"
                }
              >
                {row.getVisibleCells().map((cell) => (
                  <Td
                    key={cell.id}
                    cell={cell}
                    className="!border-[#E3E3E3] dark:!border-[#313131]"
                  />
                ))}
              </Tr>
            ))}
          </TBody>
        </Table>
      </div>
      <ListPager view={view} total={rows.length} setPage={setPage} />
    </TableWrapper>
  );
}
