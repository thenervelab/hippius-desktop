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
import { ROW_STRIPE } from "@/components/page-sections/drive/pagerStripe";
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

/** A cell that says a fact about the link, quieter than its name. */
const META = "text-cell font-medium text-drive-text-muted";

const column = (className: string) => ({ headerClassName: className, cellClassName: className });

/**
 * Each column's width and the list width it appears from. The name has none:
 * it takes what is left, since it is what a row is read by. What a hidden
 * column says is in the row's menu or its Insights.
 */
const COLUMN = {
  link: column("hidden w-[180px] @4xl:table-cell"),
  insights: column("w-[130px]"),
  views: column("hidden w-[72px] @2xl:table-cell"),
  comments: column("hidden w-[100px] @3xl:table-cell"),
  size: column("hidden w-[84px] @5xl:table-cell"),
  created: column("hidden w-[112px] @3xl:table-cell"),
  expires: column("w-[112px]"),
  actions: column("w-12 px-1"),
} as const;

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
        meta: COLUMN.link,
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
              <span className={META}>—</span>
            );
          }
          return <LinkCell shareUrl={original.folder.shareUrl} />;
        },
      }),
      ...(insightsEnabled
        ? [
            activeColumnHelper.display({
              id: "insights",
              meta: COLUMN.insights,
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
              meta: COLUMN[which],
              header: which === "views" ? "Views" : "Comments",
              enableSorting: true,
              cell: (info) => {
                const row = info.row.original;
                // A folder link is counted in its Insights, not in the listing.
                const n = row.kind === "file" ? row.file[which] : undefined;
                return typeof n === "number" ? (
                  <span className={cn(META, "tabular-nums text-drive-text-body")}>{n}</span>
                ) : (
                  <span className={META}>—</span>
                );
              },
            }),
          )
        : []),
      activeColumnHelper.accessor(
        (row) => (row.kind === "file" ? row.file.plaintextSize : -1),
        {
          id: "size",
          meta: COLUMN.size,
          header: "Size",
          enableSorting: true,
          cell: (info) => {
            const row = info.row.original;
            return (
              <span className={META}>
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
          meta: COLUMN.created,
          header: "Created",
          enableSorting: true,
          cell: (info) => {
            const row = info.row.original;
            const createdAt = row.kind === "file" ? row.file.createdAt : row.folder.createdAt;
            return (
              <span className={META}>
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
          meta: COLUMN.expires,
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
                return <Badge tone="error">Expired</Badge>;
              }
              return (
                <span className={META}>
                  {row.folder.expiresAt === null
                    ? "Never"
                    : formatRelative(row.folder.expiresAt)}
                </span>
              );
            }
            const original = row.file.expiresAt;
            if (original === null) {
              return (
                <span className={META}>
                  Never
                </span>
              );
            }
            const ms = Date.parse(original);
            const expired = !Number.isNaN(ms) && ms <= Date.now();
            return expired ? (
              <Badge tone="error">Expired</Badge>
            ) : (
              <span className={META}>{formatRelative(original)}</span>
            );
          },
        },
      ),
      activeColumnHelper.display({
        id: "actions",
        meta: COLUMN.actions,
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
    <>
      <TableWrapper className="shadow-bevel">
        <div ref={scrollerRef}>
          <Table className="table-fixed" aria-label="Shared links">
            <THead>
              {table.getHeaderGroups().map((hg) => (
                <Tr key={hg.id}>
                  {hg.headers.map((h) => (
                    <Th key={h.id} header={h} />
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
                  className={cn(
                    position % 2 === 0 ? ROW_STRIPE.odd : ROW_STRIPE.even,
                    "hover:bg-drive-row-active",
                  )}
                >
                  {row.getVisibleCells().map((cell) => (
                    <Td key={cell.id} cell={cell} className="py-1" />
                  ))}
                </Tr>
              ))}
            </TBody>
          </Table>
        </div>
      </TableWrapper>
      <ListPager view={view} total={rows.length} setPage={setPage} />
    </>
  );
}
