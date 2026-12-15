"use client";

import React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { SHARES_INSIGHTS_PARAM } from "@/app/lib/linkActivity/linkActivity";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createColumnHelper,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  type OnChangeFn,
  type SortingState,
  useReactTable,
} from "@tanstack/react-table";
import { useAtomValue, useSetAtom } from "jotai";
import {
  BarChart3,
  Check,
  Copy as CopyIcon,
  Folder as FolderIcon,
  Loader2,
  MoreVertical,
  RefreshCcw,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { openUrl } from "@tauri-apps/plugin-opener";

import DashboardTitleWrapper from "@/components/dashboard-title-wrapper";
import SharedSectionTabs from "@/components/page-sections/shared-drives/SharedSectionTabs";
import { AbstractIconWrapper, Icons } from "@/components/ui";
import MiddleTruncatedName from "@/components/ui/MiddleTruncatedName";
import NoEntriesFound from "@/components/ui/NoEntriesFound";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableWrapper,
  THead,
  TBody,
  Tr,
  Th,
  Td,
  Pagination,
} from "@/components/ui/table";
import TableActionMenu, {
  type ActionItem,
} from "@/app/components/ui/alt-table/TableActionMenu";
import { FramedDialog } from "@/components/ui/FramedDialog";
import {
  listFolderShares,
  listShares,
  reshareFolderLink,
  revokeFolderShare,
  revokeFolderShareByHash,
  revokeShare,
  updateFolderShareExpiry,
  updateFolderShareExpiryByHash,
  updateShareExpiry,
  type FolderShareSummary,
  type ReshareOutcome,
  type ShareSummary,
  type ShareTtl,
} from "@/app/lib/tauri/shares";
import { FOLDER_SHARES_QUERY_KEY } from "@/app/lib/hooks/useFolderShares";
import { pointOut } from "@/app/components/page-sections/drive/useDriveHighlight";
import {
  clearShareHistory,
  listShareHistory,
  removeShareHistory,
  type HistoryEndReason,
  type ShareHistoryEntry,
} from "@/app/lib/tauri/shareHistory";
import {
  insightsSheetAtom,
  shareInsightsEnabledAtom,
  folderShareFeatureEnabledAtom,
  folderShareRevokeByHashEnabledAtom,
  shareFeatureEnabledAtom,
  shareListingCountsEnabledAtom,
} from "@/app/lib/global-atoms/sharesAtoms";
import { getLinkActivity } from "@/app/lib/tauri/folderInsights";
import { InsightsButton } from "@/components/page-sections/drive/CaptureInsightsButton";
import {
  folderInsightsAtom,
  folderShareInsightsEnabledAtom,
  LINK_ACTIVITY_QUERY_KEY,
  type FolderInsightsTarget,
} from "@/components/page-sections/shares/folder-insights/folderInsightsTarget";
import { errorMessage } from "@/app/lib/utils/errorUtils";
import { formatBytes } from "@/lib/utils/formatBytes";
import { formatRelative } from "@/app/lib/utils/timeRelative";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import {
  parseSharesHighlight,
  SHARES_HIGHLIGHT_PARAM,
} from "@/app/lib/utils/sharesPageLink";
import { cn } from "@/lib/utils";
import { LIVE_DATA_REFRESH_MS } from "@/lib/constants";
import { isFolderLinkPaused, PAUSED_BADGE, pausedTooltip } from "@/app/lib/utils/folderLinkPause";
import {
  activeShareRowId,
  folderShareRowPlan,
  mergeActiveShareRows,
  OLD_LINK_BADGE,
  OLD_LINK_TOOLTIP,
  pickHistoryRowDisplay,
  withLinkActivity,
  type ActiveShareRow,
} from "./shareRowDisplay";
import FolderShareScope from "@/app/(pages)/shares/FolderShareScope";
import { VIEW_INSIGHTS_LABEL } from "@/components/page-sections/drive/useCaptureInsightsItem";
import {
  DRIVE_LIST_PAGE_SIZE,
  resolveFolderListPage,
} from "@/components/page-sections/drive/folder-list/folderListPaging";

const SHARES_QUERY_KEY = "shares-list";
const HISTORY_QUERY_KEY = "shares-history-list";

/**
 * Rows per page on both lists, the page size of Shared Drives and the Drive
 * page's drive list. With this many or fewer there is no pager.
 */
const SHARES_PAGE_SIZE = DRIVE_LIST_PAGE_SIZE;

/**
 * One list's page: paged in the client (the listings arrive whole) over the
 * sorted rows, clamped so a revoke or remove that empties the last page steps
 * back to the one before, and back to page 1 whenever the sort changes.
 */
function useListPage(total: number) {
  const [page, setPage] = React.useState(1);
  const view = resolveFolderListPage({ total, page, pageSize: SHARES_PAGE_SIZE });
  // The view is already clamped; this keeps the state with it, so a row
  // coming back later does not jump the list to a page nobody asked for.
  const shownPage = view.page;
  React.useEffect(() => {
    if (shownPage !== page) setPage(shownPage);
  }, [shownPage, page]);
  return { view, setPage };
}

/** A sort change that also takes the list back to its first page. */
function sortingResetsPage(
  setSorting: React.Dispatch<React.SetStateAction<SortingState>>,
  setPage: (page: number) => void,
): OnChangeFn<SortingState> {
  return (updater) => {
    setSorting(updater);
    setPage(1);
  };
}

/** The pager under a list, drawn only once the list outgrows a page. */
function ListPager({
  view,
  total,
  setPage,
}: {
  view: ReturnType<typeof resolveFolderListPage>;
  total: number;
  setPage: (page: number) => void;
}) {
  if (!view.showPager) return null;
  return (
    <Pagination
      className="px-4 py-3 border-t border-[#E3E3E3] dark:border-[#313131]"
      currentPage={view.page}
      totalPages={view.totalPages}
      setPage={setPage}
      totalCount={total}
      pageSize={SHARES_PAGE_SIZE}
    />
  );
}

// Destructive accent — matches drive/DeleteConfirmationDialog so the
// "revoke this link" and "clear history" framed dialogs read as
// destructive (red frame border + red icon badge).
const DESTRUCTIVE_BG = "bg-[#fc7d73]";

/** What the revoke-confirmation dialog is about to revoke: the two share
 *  kinds go through different IPCs but share the confirm idiom. */
/**
 * What the confirm dialog is about to revoke.
 *
 * A discriminated union rather than one `token` field, because the two carry
 * DIFFERENT things: a file row's plaintext share token, and a folder row's
 * token HASH. `revokeFolderShare` takes the former and
 * `revokeFolderShareByHash` the latter, so a single `string` would let a
 * future edit hand one to the other and still type-check.
 */
type PendingRevoke =
  | { kind: "file"; shareToken: string }
  | { kind: "folder"; tokenHash: string };

// `useSearchParams` needs a Suspense boundary in a static export.
export default function MySharesPage() {
  return (
    <React.Suspense>
      <MySharesContent />
    </React.Suspense>
  );
}

function MySharesContent() {
  const { polkadotAddress } = useWalletAuth();
  const shareEnabled = useAtomValue(shareFeatureEnabledAtom);
  const folderSharesEnabled = useAtomValue(folderShareFeatureEnabledAtom);
  const queryClient = useQueryClient();
  const router = useRouter();
  // Rows the drive's link badge pointed at (`sharesPageHref`).
  const searchParams = useSearchParams();
  const highlightParam = searchParams.get(SHARES_HIGHLIGHT_PARAM);
  // A link activity notification or the tray names a link whose Insights to open.
  const insightsParam = searchParams.get(SHARES_INSIGHTS_PARAM);
  const openLinkInsights = useSetAtom(insightsSheetAtom);
  const highlightedRowIds = React.useMemo(
    () => parseSharesHighlight(highlightParam),
    [highlightParam],
  );
  const [pendingRevoke, setPendingRevoke] = React.useState<PendingRevoke | null>(null);
  const [revokeBusy, setRevokeBusy] = React.useState(false);
  const [busyToken, setBusyToken] = React.useState<string | null>(null);
  const [clearAllOpen, setClearAllOpen] = React.useState(false);
  const [reshared, setReshared] = React.useState<ReshareOutcome | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: [SHARES_QUERY_KEY, polkadotAddress],
    queryFn: () => listShares(),
    enabled: Boolean(polkadotAddress) && shareEnabled,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: LIVE_DATA_REFRESH_MS,
  });

  // Gated on the `folder_shares` capability, not just the share flag: the
  // endpoint only exists on new servers, so an old deployment sees no
  // request and the page simply shows no folder rows.
  const { data: folderData } = useQuery({
    queryKey: [FOLDER_SHARES_QUERY_KEY, polkadotAddress],
    queryFn: () => listFolderShares(),
    enabled: Boolean(polkadotAddress) && shareEnabled && folderSharesEnabled,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: LIVE_DATA_REFRESH_MS,
  });

  const { data: historyData } = useQuery({
    queryKey: [HISTORY_QUERY_KEY, polkadotAddress],
    queryFn: () => listShareHistory(),
    enabled: Boolean(polkadotAddress) && shareEnabled,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: LIVE_DATA_REFRESH_MS,
  });

  // Views, comments and each link's Insights switch, read by Rust from the
  // same listings. Only on a server with Insights; the table never waits on it.
  const insightsEnabled = useAtomValue(shareInsightsEnabledAtom);
  const { data: activity } = useQuery({
    queryKey: [LINK_ACTIVITY_QUERY_KEY, polkadotAddress],
    queryFn: () => getLinkActivity(),
    enabled: Boolean(polkadotAddress) && shareEnabled && insightsEnabled,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: LIVE_DATA_REFRESH_MS,
  });

  // Open the named link's Insights once the listing has it, then drop the
  // parameter so a reload or Back does not open it again. A link no longer
  // listed (revoked since) opens nothing.
  React.useEffect(() => {
    if (!insightsParam || !data) return;
    const row = data.find((r) => r.shareToken === insightsParam);
    if (row) openLinkInsights({ shareToken: row.shareToken, fileName: row.filename });
    router.replace("/shares");
  }, [insightsParam, data, openLinkInsights, router]);

  const mergedRows = React.useMemo(
    () => withLinkActivity(mergeActiveShareRows(data, folderData), activity),
    [data, folderData, activity],
  );

  const confirmRevoke = async () => {
    if (!pendingRevoke) return;
    setRevokeBusy(true);
    try {
      if (pendingRevoke.kind === "folder") {
        // Folder actions are keyed by `tokenHash`, the one id every row has.
        // Prefer the plaintext token when this device minted the share: that
        // path also forgets the local secret and clears the folder badge,
        // which the by-hash route cannot do. The Rust layer is the authority
        // on whether by-hash is permitted at all — it refuses outright on a
        // server without those routes rather than trusting their 404.
        const folderRow = folderData?.find((r) => r.tokenHash === pendingRevoke.tokenHash);
        if (folderRow?.shareToken) {
          await revokeFolderShare(folderRow.shareToken);
        } else {
          await revokeFolderShareByHash(pendingRevoke.tokenHash);
        }
        queryClient.invalidateQueries({ queryKey: [FOLDER_SHARES_QUERY_KEY, polkadotAddress] });
      } else {
        await revokeShare(pendingRevoke.shareToken);
        queryClient.invalidateQueries({ queryKey: [SHARES_QUERY_KEY, polkadotAddress] });
        queryClient.invalidateQueries({ queryKey: [HISTORY_QUERY_KEY, polkadotAddress] });
      }
      toast.success("Share link revoked");
    } catch (err) {
      toast.error(`Could not revoke share link: ${errorMessage(err)}`);
    } finally {
      setRevokeBusy(false);
      setPendingRevoke(null);
    }
  };

  const onRemoveHistory = async (token: string) => {
    try {
      await removeShareHistory(token);
      queryClient.invalidateQueries({ queryKey: [HISTORY_QUERY_KEY, polkadotAddress] });
    } catch (err) {
      toast.error(`Could not remove from history: ${errorMessage(err)}`);
    }
  };

  // Change a link's expiry in place. Unlike the reshare this replaces, the URL
  // the user already handed out keeps working — only the row's expiry moves.
  const onChangeExpiry = async (token: string, ttl: ShareTtl) => {
    setBusyToken(token);
    try {
      const expiresAt = await updateShareExpiry(token, ttl);
      toast.success(
        expiresAt === null
          ? "Link will stay active until you revoke it"
          : "Link expiry updated",
      );
      queryClient.invalidateQueries({ queryKey: [SHARES_QUERY_KEY, polkadotAddress] });
    } catch (err) {
      toast.error(`Could not update expiry: ${errorMessage(err)}`);
    } finally {
      setBusyToken(null);
    }
  };

  // Folder twin of `onChangeExpiry` — same flat expiry presets, different IPC
  // and cache key.
  const onChangeFolderExpiry = async (tokenHash: string, ttl: ShareTtl) => {
    setBusyToken(tokenHash);
    try {
      // Same token-preferred routing as revoke; see `confirmRevoke`.
      const folderRow = folderData?.find((r) => r.tokenHash === tokenHash);
      const expiresAt = folderRow?.shareToken
        ? await updateFolderShareExpiry(folderRow.shareToken, ttl)
        : await updateFolderShareExpiryByHash(tokenHash, ttl);
      toast.success(
        expiresAt === null
          ? "Link will stay active until you revoke it"
          : "Link expiry updated",
      );
      queryClient.invalidateQueries({ queryKey: [FOLDER_SHARES_QUERY_KEY, polkadotAddress] });
    } catch (err) {
      toast.error(`Could not update expiry: ${errorMessage(err)}`);
    } finally {
      setBusyToken(null);
    }
  };

  // Replace a link that carries the drive key with one that does not. Rust
  // mints the new link and revokes the old one; the outcome is shown once,
  // since a new password is never stored.
  const onReshareFolder = async (tokenHash: string) => {
    const folderRow = folderData?.find((r) => r.tokenHash === tokenHash);
    if (!folderRow?.shareToken) return;
    setBusyToken(tokenHash);
    try {
      setReshared(await reshareFolderLink(folderRow.shareToken));
      queryClient.invalidateQueries({ queryKey: [FOLDER_SHARES_QUERY_KEY, polkadotAddress] });
    } catch (err) {
      toast.error(`Could not reshare the link: ${errorMessage(err)}`);
    } finally {
      setBusyToken(null);
    }
  };

  const onCopy = async (url: string | null) => {
    if (!url) {
      toast.error("This share's key is not on this device — copy it from the device that created it.");
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Link copied to clipboard");
    } catch (err) {
      toast.error(`Could not copy link: ${errorMessage(err)}`);
    }
  };

  return (
    <DashboardTitleWrapper mainText="Shared Links">
      <div className="flex flex-col px-4 pb-6">
        <SharedSectionTabs current="links" className="pt-2" />
        <button
          onClick={() => router.push("/files")}
          className="mt-3 mb-4 flex items-center gap-2 font-semibold text-base text-grey-10 dark:text-grey-light-100 hover:text-primary-50 transition-colors rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-50 focus-visible:ring-offset-2 w-fit"
        >
          <Icons.ArrowLeft className="size-4" />
          Back
        </button>

        {!shareEnabled && <FeatureUnavailable />}

        {shareEnabled && (
          <div className="flex flex-col gap-6">
            {/* Active Shares card */}
            <SectionCard
              title="Active Shares"
              count={mergedRows.length}
              countLabel="link"
              countLabelPlural="links"
            >
              {isLoading && (
                <div className="flex items-center gap-2 text-sm text-grey-40 dark:text-grey-dark-600 px-4 py-6">
                  <Loader2 className="size-4 animate-spin" />
                  Loading shared links…
                </div>
              )}
              {error && (
                <p className="text-sm text-error-50 px-4 py-6">
                  Couldn&apos;t load shares: {errorMessage(error)}
                </p>
              )}
              {!isLoading && !error && mergedRows.length === 0 && (
                <NoEntriesFound
                  title="No shared links yet"
                  description='Right-click any synced file or folder and choose "Share via link" to mint a public link. Active links appear here with options to copy, refresh the expiry, or revoke.'
                  cardView={false}
                  className="!bg-white dark:!bg-black-600 p-4 sm:p-8"
                />
              )}
              {!isLoading && mergedRows.length > 0 && (
                <ActiveSharesTable
                  rows={mergedRows}
                  onCopy={onCopy}
                  onRevoke={(kind, id) =>
                    setPendingRevoke(
                      kind === "file"
                        ? { kind, shareToken: id }
                        : { kind, tokenHash: id },
                    )
                  }
                  onChangeExpiry={onChangeExpiry}
                  onChangeFolderExpiry={onChangeFolderExpiry}
                  onReshareFolder={onReshareFolder}
                  busyToken={busyToken}
                  highlightedRowIds={highlightedRowIds}
                />
              )}
            </SectionCard>

            {/* History card */}
            {historyData && historyData.length > 0 && (
              <SectionCard
                title="History"
                count={historyData.length}
                countLabel="entry"
                countLabelPlural="entries"
                action={
                  <button
                    onClick={() => setClearAllOpen(true)}
                    className={cn(
                      "group inline-flex items-center gap-1.5 h-7 px-2.5 rounded-[6px]",
                      "text-xs font-medium tracking-[-0.12px]",
                      "border transition-all duration-150",
                      "focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-1",
                      "focus-visible:ring-error-50 focus-visible:ring-offset-white",
                      "dark:focus-visible:ring-offset-black-primary-bg",
                      // Light mode: soft red surface, red text, subtle red border
                      "bg-error-100 text-error-60 border-error-90",
                      "hover:bg-error-60 hover:text-white hover:border-error-60",
                      "active:bg-error-70 active:border-error-70",
                      "shadow-[0px_1px_1.1px_rgba(0,0,0,0.04)]",
                      // Dark mode: translucent red wash, brighter red text
                      "dark:bg-error-50/10 dark:text-error-50 dark:border-error-50/30",
                      "dark:hover:bg-error-50 dark:hover:text-white dark:hover:border-error-50",
                      "dark:active:bg-error-60 dark:active:border-error-60",
                    )}
                  >
                    <Trash2 className="size-3.5 transition-transform group-hover:scale-110" />
                    Clear all
                  </button>
                }
              >
                {/* Folder shares are deliberately absent here: their dead
                    state lives ON the listing row above until the server
                    reaper sweeps it, so history only tracks file links. */}
                <p className="px-4 pt-3 text-xs text-grey-50 dark:text-grey-dark-600">
                  File links that expired or were revoked. Folder links keep
                  their revoked or expired state in the list above instead.
                </p>
                <HistoryTable rows={historyData} onRemove={onRemoveHistory} />
              </SectionCard>
            )}
          </div>
        )}

        {/* Revoke confirmation */}
        <FramedDialog
          open={pendingRevoke !== null}
          onClose={() => { if (!revokeBusy) setPendingRevoke(null); }}
          title="Revoke this link?"
          icon={<Trash2 className="size-[18px] text-white" strokeWidth={2.5} />}
          borderClassName={DESTRUCTIVE_BG}
          iconBgClassName={DESTRUCTIVE_BG}
          maxWidth="max-w-[585px]"
          cardClassName="bg-white dark:bg-[#161616]"
          contentClassName="sm:w-[405px]"
        >
          <p className="mb-6 text-center text-base font-medium leading-[22px] tracking-[-0.32px] text-grey-20 dark:text-grey-dark-700 font-geist">
            Anyone with the link will lose access immediately. This can&apos;t be undone.
          </p>
          <Button
            variant="destructive"
            size="auto"
            onClick={confirmRevoke}
            disabled={revokeBusy}
            loading={revokeBusy}
            className="h-[52px] w-full text-white"
          >
            {revokeBusy ? "Revoking…" : "Revoke link"}
          </Button>
          <Button
            variant="defaultStable"
            size="auto"
            onClick={() => setPendingRevoke(null)}
            disabled={revokeBusy}
            className={cn(
              "mt-3 h-[52px] w-full rounded-[6px] border bg-transparent text-base font-normal tracking-[-0.36px]",
              "border-[#e3e3e3] text-grey-10 hover:bg-grey-90",
              "dark:border-[#494949] dark:text-white dark:hover:bg-[#2c2c2c]",
            )}
          >
            Cancel
          </Button>
        </FramedDialog>

        <ReshareDoneDialog outcome={reshared} onClose={() => setReshared(null)} onCopy={onCopy} />

        {/* Clear history confirmation */}
        <FramedDialog
          open={clearAllOpen}
          onClose={() => setClearAllOpen(false)}
          title="Clear all share history?"
          icon={<Trash2 className="size-[18px] text-white" strokeWidth={2.5} />}
          borderClassName={DESTRUCTIVE_BG}
          iconBgClassName={DESTRUCTIVE_BG}
          maxWidth="max-w-[585px]"
          cardClassName="bg-white dark:bg-[#161616]"
          contentClassName="sm:w-[405px]"
        >
          <p className="mb-6 text-center text-base font-medium leading-[22px] tracking-[-0.32px] text-grey-20 dark:text-grey-dark-700 font-geist">
            This removes {historyData?.length ?? 0}{" "}
            {(historyData?.length ?? 0) === 1 ? "entry" : "entries"} from this device&apos;s history.
            The shares are already revoked or expired — this only clears the local list.
          </p>
          <Button
            variant="destructive"
            size="auto"
            onClick={async () => {
              try {
                await clearShareHistory();
                queryClient.invalidateQueries({ queryKey: [HISTORY_QUERY_KEY, polkadotAddress] });
                setClearAllOpen(false);
              } catch (err) {
                toast.error(`Could not clear history: ${errorMessage(err)}`);
              }
            }}
            className="h-[52px] w-full text-white"
          >
            Clear history
          </Button>
          <Button
            variant="defaultStable"
            size="auto"
            onClick={() => setClearAllOpen(false)}
            className={cn(
              "mt-3 h-[52px] w-full rounded-[6px] border bg-transparent text-base font-normal tracking-[-0.36px]",
              "border-[#e3e3e3] text-grey-10 hover:bg-grey-90",
              "dark:border-[#494949] dark:text-white dark:hover:bg-[#2c2c2c]",
            )}
          >
            Cancel
          </Button>
        </FramedDialog>
      </div>
    </DashboardTitleWrapper>
  );
}

/* -------------------------------------------------------------------------- */
/*  Section card — billing-style outer card with mono header                 */
/* -------------------------------------------------------------------------- */

interface SectionCardProps {
  title: string;
  count: number;
  countLabel: string;
  countLabelPlural: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}

function SectionCard({ title, count, countLabel, countLabelPlural, action, children }: SectionCardProps) {
  return (
    <div className="flex flex-col items-center w-full rounded-[8px] border overflow-hidden bg-grey-light-300 border-grey-dark-100 dark:bg-black-primary-bg dark:border-black-300 shadow-[0px_1px_1.1px_rgba(0,0,0,0.04)]">
      {/* Header row */}
      <div className="flex h-[46px] w-full items-center justify-between pl-[14px] pr-[10px]">
        <div className="flex items-baseline gap-2">
          <p className="font-mono font-medium text-[12px] leading-[18px] tracking-[-0.24px] text-primary-40 dark:text-primary-brand-dark uppercase">
            {title}
          </p>
          <span className="text-[11px] text-grey-50 dark:text-grey-dark-600">
            {count} {count === 1 ? countLabel : countLabelPlural}
          </span>
        </div>
        {action}
      </div>
      {/* Inner white card */}
      <div className="flex flex-col w-full flex-1 border-t border-grey-dark-100 bg-white dark:bg-black-600 dark:border-black-300 overflow-hidden">
        {children}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Active shares table                                                       */
/* -------------------------------------------------------------------------- */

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

function ActiveSharesTable({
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

function ActiveNameCell({ row }: { row: ShareSummary }) {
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
function FolderNameCell({ row }: { row: FolderShareSummary }) {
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

/**
 * Expiry presets offered in a live link's row menu, matching the create-time
 * chooser. Rendered as separate menu items rather than a nested submenu — the
 * `RowActionMenu` is a flat list, and four extra entries read better than a
 * bespoke nested control for a rarely-used action.
 */
const EXPIRY_ACTIONS: ReadonlyArray<{ label: string; ttl: ShareTtl }> = [
  { label: "Expire in 24 hours", ttl: "24h" },
  { label: "Expire in 7 days", ttl: "7d" },
  { label: "Expire in 30 days", ttl: "30d" },
  { label: "Never expire", ttl: "never" },
];

function ActiveActionsCell({
  row,
  onCopy,
  onRevoke,
  onChangeExpiry,
  isBusy,
}: {
  row: ShareSummary;
  onCopy: (url: string | null) => void;
  onRevoke: (token: string) => void;
  onChangeExpiry: (token: string, ttl: ShareTtl) => void;
  isBusy: boolean;
}) {
  // Insights for a file link, once the server has them.
  const insightsEnabled = useAtomValue(shareInsightsEnabledAtom);
  const openInsights = useSetAtom(insightsSheetAtom);
  if (isBusy) {
    return (
      <div className="flex justify-center items-center h-8">
        <Loader2 className="size-4 animate-spin text-grey-40 dark:text-grey-dark-600" />
      </div>
    );
  }

  const items: ActionItem[] = [
    ...(insightsEnabled
      ? [
          {
            icon: <BarChart3 className="size-4" />,
            itemTitle: VIEW_INSIGHTS_LABEL,
            onItemClick: () => openInsights({ shareToken: row.shareToken, fileName: row.filename }),
          },
        ]
      : []),
    {
      icon: <CopyIcon className="size-4" />,
      itemTitle: "Copy link",
      onItemClick: () => onCopy(row.shareUrl),
      disabled: !row.shareUrl,
      tooltip: row.shareUrl
        ? row.isPrivate
          ? "This link needs the password you set when you created it."
          : undefined
        : "The link can only be copied from the device that created it.",
    },
    // Expiry is the only mutable property of a live link. There is
    // deliberately no "change password" action: the server holds no key
    // material and this device does not keep a private share's raw key, so a
    // different password means revoking and re-sharing.
    ...EXPIRY_ACTIONS.map(({ label, ttl }) => ({
      icon: <RefreshCcw className="size-4" />,
      itemTitle: label,
      onItemClick: () => onChangeExpiry(row.shareToken, ttl),
    })),
    {
      icon: <Trash2 className="size-4" />,
      itemTitle: "Revoke",
      onItemClick: () => onRevoke(row.shareToken),
      variant: "destructive",
    },
  ];
  return <RowActionMenu items={items} />;
}

/**
 * Actions for a folder-share row, mirroring the file row's flat menu
 * (Copy, the expiry presets, Revoke) with the folder listing's extra
 * states: Copy is suppressed on dead rows even when the URL is locally
 * resolvable, the expiry presets are disabled on expired rows (the server
 * PATCH 404s them), and revoke/expiry are disabled — with the console's
 * honest tooltips — on rows minted on another device.
 */
function FolderActionsCell({
  row,
  onCopy,
  onRevoke,
  onChangeExpiry,
  onReshare,
  isBusy,
  canActByHash,
  onViewInsights,
}: {
  row: FolderShareSummary;
  /** Opens the folder link's Insights; absent on a server without them. */
  onViewInsights?: () => void;
  onCopy: (url: string | null) => void;
  /** Replace a link that carries the drive key; offered per `canReshare`. */
  onReshare: (tokenHash: string) => void;
  /** Keyed by `tokenHash`, which every row has — `shareToken` is null for a
   *  row this device did not mint, and those are now actionable too. */
  onRevoke: (tokenHash: string) => void;
  onChangeExpiry: (tokenHash: string, ttl: ShareTtl) => void;
  isBusy: boolean;
  canActByHash: boolean;
}) {
  if (isBusy) {
    return (
      <div className="flex justify-center items-center h-8">
        <Loader2 className="size-4 animate-spin text-grey-40 dark:text-grey-dark-600" />
      </div>
    );
  }

  const plan = folderShareRowPlan(row, undefined, canActByHash);

  const items: ActionItem[] = [
    ...(onViewInsights
      ? [
          {
            icon: <BarChart3 className="size-4" />,
            itemTitle: VIEW_INSIGHTS_LABEL,
            onItemClick: onViewInsights,
          },
        ]
      : []),
    {
      icon: <CopyIcon className="size-4" />,
      itemTitle: "Copy link",
      onItemClick: () => {
        if (plan.canCopy) onCopy(row.shareUrl);
      },
      disabled: !plan.canCopy,
      tooltip: plan.canCopy
        ? row.isPrivate
          ? "This link needs the password you set when you created it."
          : undefined
        : plan.copyTooltip,
    },
    ...(plan.canReshare
      ? [
          {
            icon: <RefreshCcw className="size-4" />,
            itemTitle: "Reshare with a safer link",
            onItemClick: () => onReshare(row.tokenHash),
            tooltip: OLD_LINK_TOOLTIP,
          },
        ]
      : []),
    ...EXPIRY_ACTIONS.map(({ label, ttl }) => ({
      icon: <RefreshCcw className="size-4" />,
      itemTitle: label,
      onItemClick: () => {
        if (plan.canChangeExpiry) onChangeExpiry(row.tokenHash, ttl);
      },
      disabled: !plan.canChangeExpiry,
      tooltip: plan.expiryTooltip,
    })),
    {
      icon: <Trash2 className="size-4" />,
      itemTitle: "Revoke",
      onItemClick: () => {
        if (plan.canRevoke) onRevoke(row.tokenHash);
      },
      disabled: !plan.canRevoke,
      tooltip: plan.revokeTooltip,
      variant: "destructive",
    },
  ];
  return <RowActionMenu items={items} />;
}

/**
 * The link a reshare made, shown once: a new password is never stored, so
 * this is the only time the app can show it. Says whether the old link still
 * works, since Rust reports a revoke that failed rather than losing the new
 * link to an error.
 */
function ReshareDoneDialog({
  outcome,
  onClose,
  onCopy,
}: {
  outcome: ReshareOutcome | null;
  onClose: () => void;
  onCopy: (url: string | null) => void;
}) {
  const link = outcome?.link;
  return (
    <FramedDialog
      open={outcome !== null}
      onClose={onClose}
      title="New link ready"
      icon={<Check className="size-[18px] text-white" strokeWidth={2.5} />}
      borderClassName="bg-primary-50"
      iconBgClassName="bg-primary-50"
      maxWidth="max-w-[585px]"
      cardClassName="bg-white dark:bg-[#161616]"
      contentClassName="sm:w-[405px]"
    >
      <p className="mb-4 text-center text-sm text-grey-20 dark:text-grey-dark-700 font-geist">
        {outcome?.oldLinkRevoked
          ? "The old link no longer works. Send this one instead: it opens only this folder's files."
          : "The old link could not be turned off and still works. Revoke it from this page, then send this one."}
      </p>
      <input
        readOnly
        aria-label="New link"
        value={link?.shareUrl ?? ""}
        onFocus={(e) => e.currentTarget.select()}
        className="mb-3 w-full rounded-[8px] border border-grey-80 bg-white p-3 font-mono text-xs dark:border-[#494949] dark:bg-[#1f1f1f]"
      />
      {link?.password && (
        <>
          <p className="mb-1.5 text-xs font-medium text-grey-30 dark:text-grey-dark-700">Password</p>
          <input
            readOnly
            aria-label="New password"
            value={link.password}
            onFocus={(e) => e.currentTarget.select()}
            className="mb-1.5 w-full rounded-[8px] border border-grey-80 bg-white p-3 font-mono text-xs dark:border-[#494949] dark:bg-[#1f1f1f]"
          />
          <p className="mb-3 text-xs text-grey-50 dark:text-grey-dark-600">
            This link has a new password. Send it separately: it can&apos;t be shown again.
          </p>
        </>
      )}
      <Button
        variant="primary"
        size="auto"
        onClick={() => onCopy(link?.shareUrl ?? null)}
        className="h-[52px] w-full text-white"
      >
        <CopyIcon className="mr-2 size-4" />
        Copy link
      </Button>
      <Button
        variant="defaultStable"
        size="auto"
        onClick={onClose}
        className="mt-3 h-[52px] w-full rounded-[6px] text-base font-normal tracking-[-0.36px]"
      >
        Done
      </Button>
    </FramedDialog>
  );
}

/* -------------------------------------------------------------------------- */
/*  History table                                                             */
/* -------------------------------------------------------------------------- */

const historyColumnHelper = createColumnHelper<ShareHistoryEntry>();

interface HistoryTableProps {
  rows: ShareHistoryEntry[];
  onRemove: (token: string) => void;
}

function HistoryTable({ rows, onRemove }: HistoryTableProps) {
  const [sorting, setSorting] = React.useState<SortingState>([]);
  // Removing the last entry on the last page steps back a page.
  const { view, setPage } = useListPage(rows.length);

  const columns = React.useMemo(
    () => [
      historyColumnHelper.accessor((row) => row.filename ?? "", {
        id: "name",
        header: "Name",
        enableSorting: true,
        sortingFn: (a, b) =>
          pickHistoryRowDisplay(a.original.filename).text.localeCompare(
            pickHistoryRowDisplay(b.original.filename).text,
          ),
        cell: (info) => <HistoryNameCell entry={info.row.original} />,
      }),
      historyColumnHelper.accessor((row) => row.plaintextSize ?? -1, {
        id: "size",
        header: "Size",
        enableSorting: true,
        cell: (info) => {
          const size = info.row.original.plaintextSize;
          return (
            <span className="font-medium text-grey-20 dark:text-grey-dark-200">
              {size !== null ? formatBytes(size) : "—"}
            </span>
          );
        },
      }),
      historyColumnHelper.accessor((row) => Date.parse(row.createdAt), {
        id: "created",
        header: "Created",
        enableSorting: true,
        cell: (info) => (
          <span className="font-medium text-grey-20 dark:text-grey-dark-200">
            {formatRelative(info.row.original.createdAt)}
          </span>
        ),
      }),
      historyColumnHelper.accessor((row) => Date.parse(row.endedAt), {
        id: "endsAt",
        header: "Ended",
        enableSorting: true,
        cell: (info) => {
          const entry = info.row.original;
          return (
            <span className="font-medium text-grey-20 dark:text-grey-dark-200">
              {historyEndedPhrase(entry.endReason)} {formatRelative(entry.endedAt)}
            </span>
          );
        },
      }),
      historyColumnHelper.display({
        id: "actions",
        header: "",
        enableSorting: false,
        cell: ({ row }) => (
          <RowActionMenu
            items={[
              {
                icon: <Trash2 className="size-4" />,
                itemTitle: "Remove from history",
                onItemClick: () => onRemove(row.original.shareToken),
                variant: "destructive",
              },
            ]}
          />
        ),
      }),
    ],
    [onRemove],
  );

  const table = useReactTable({
    data: rows,
    columns,
    state: { sorting, pagination: { pageIndex: view.page - 1, pageSize: SHARES_PAGE_SIZE } },
    onSortingChange: sortingResetsPage(setSorting, setPage),
    // The history query polls, and a reset on every new data array would
    // bounce the user back to page 1 mid-browse.
    autoResetPageIndex: false,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    getRowId: (row) => row.shareToken,
  });

  return (
    <TableWrapper className="border-0 shadow-none bg-transparent dark:bg-transparent dark:border-0 dark:shadow-none rounded-none">
      <div className="overflow-x-auto custom-scrollbar-thin">
        <Table className="min-w-[400px]">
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
              <Tr key={row.id}>
                {row.getVisibleCells().map((cell) => (
                  <Td
                    key={cell.id}
                    cell={cell}
                    className={cn(
                      "!border-[#E3E3E3] dark:!border-[#313131]",
                      position % 2 === 0
                        ? "bg-[#fbfbfb] dark:bg-[#161616]"
                        : "bg-[#f5f5f5] dark:bg-[#1e1e1e]",
                    )}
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

function HistoryNameCell({ entry }: { entry: ShareHistoryEntry }) {
  const display = pickHistoryRowDisplay(entry.filename);
  return (
    <div className="flex items-center gap-2 min-w-0 max-w-[260px]">
      <Icons.Link className="size-3.5 shrink-0 text-grey-40 dark:text-grey-dark-600" />
      {display.isPlaceholder ? (
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-xs italic text-grey-50 dark:text-grey-dark-600 truncate" title={display.text}>
            {display.text}
          </span>
          <HistoryStatusBadge reason={entry.endReason} />
        </div>
      ) : (
        <MiddleTruncatedName
          name={display.text}
          textClassName="text-xs font-medium text-grey-20 dark:text-grey-dark-200"
          suffix={
            <span className="ml-1.5">
              <HistoryStatusBadge reason={entry.endReason} />
            </span>
          }
        />
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Link cell                                                                 */
/* -------------------------------------------------------------------------- */

function LinkCell({ shareUrl }: { shareUrl: string | null }) {
  const [copied, setCopied] = React.useState(false);

  const handleCopy = async () => {
    if (!shareUrl || copied) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      toast.success("Link copied to clipboard");
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Could not copy link");
    }
  };

  if (!shareUrl) {
    return (
      <span className="text-xs italic text-grey-50 dark:text-grey-dark-600">
        Not available on this device
      </span>
    );
  }

  return (
    <div className="flex items-center gap-1.5 min-w-0 max-w-[320px]">
      {/* The webview must not navigate itself to the share page; hand the
          link to the system browser, like every other external link here. */}
      <button
        type="button"
        onClick={() => {
          openUrl(shareUrl).catch((err) =>
            toast.error(`Could not open link: ${errorMessage(err)}`),
          );
        }}
        className="min-w-0 text-left text-xs text-primary-50 font-mono truncate hover:underline underline-offset-2 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-50"
        title={shareUrl}
      >
        {shareUrl}
      </button>
      <button
        type="button"
        onClick={handleCopy}
        title={copied ? "Copied!" : "Copy link"}
        aria-label="Copy link"
        className={cn(
          "shrink-0 p-1 rounded transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-50",
          copied
            ? "text-success-50"
            : "text-grey-40 hover:text-grey-10 hover:bg-grey-90 dark:text-grey-dark-600 dark:hover:text-white dark:hover:bg-black-400",
        )}
      >
        {copied ? <Check className="size-3.5" /> : <CopyIcon className="size-3.5" />}
      </button>
    </div>
  );
}

function RowActionMenu({ items }: { items: ActionItem[] }) {
  return (
    <div className="flex justify-center items-center">
      <TableActionMenu dropdownTitle="" items={items}>
        <Button
          variant="ghost"
          size="auto"
          className="h-6 w-6 p-0 text-grey-50 dark:text-grey-dark-600 hover:text-grey-10 dark:hover:text-white action-menu-area"
        >
          <MoreVertical className="size-4" />
        </Button>
      </TableActionMenu>
    </div>
  );
}

function historyEndedPhrase(reason: HistoryEndReason): string {
  switch (reason) {
    case "expired":      return "Expired";
    case "revoked_here": return "Revoked";
    case "revoked_elsewhere": return "Revoked elsewhere";
  }
}

function HistoryStatusBadge({ reason }: { reason: HistoryEndReason }) {
  switch (reason) {
    case "expired":
      return <Badge tone="muted">Expired</Badge>;
    case "revoked_here":
      return <Badge tone="error">Revoked</Badge>;
    case "revoked_elsewhere":
      return <Badge tone="muted-italic">Revoked elsewhere</Badge>;
  }
}

/** A folder link the server keeps off while its folder is in Trash. */
function PausedBadge({ row }: { row: FolderShareSummary }) {
  return (
    <span title={pausedTooltip(row)} data-testid="folder-link-paused">
      <Badge tone="muted">{PAUSED_BADGE}</Badge>
      <span className="sr-only">{pausedTooltip(row)}</span>
    </span>
  );
}

function Badge({ tone, children }: { tone: "muted" | "muted-italic" | "error"; children: React.ReactNode }) {
  const base = "text-[10px] font-medium uppercase tracking-wide px-1.5 py-0.5 rounded shrink-0";
  const toneClass =
    tone === "error"
      ? "bg-error-100 text-error-50 dark:bg-error-50/20 dark:text-error-50"
      : tone === "muted-italic"
        ? "bg-grey-90 text-grey-30 italic dark:bg-black-400 dark:text-grey-dark-600"
        : "bg-grey-90 text-grey-30 dark:bg-black-400 dark:text-grey-dark-600";
  return <span className={cn(base, toneClass)}>{children}</span>;
}

function FeatureUnavailable() {
  return (
    <div className="flex flex-col items-center justify-center text-center px-6 py-10 bg-white dark:bg-black-600 border border-grey-dark-100 dark:border-black-300 rounded-[8px]">
      <AbstractIconWrapper className="size-10 mb-2.5">
        <Icons.Link className="absolute size-5 text-grey-40 dark:text-grey-dark-600" />
      </AbstractIconWrapper>
      <h3 className="text-grey-10 dark:text-grey-light-100 font-medium text-sm">File sharing unavailable</h3>
      <p className="text-xs text-grey-60 dark:text-grey-dark-600 mt-1 max-w-sm">
        The connected server doesn&apos;t advertise the file-sharing capability. Update the server, or
        connect to one that supports public links.
      </p>
    </div>
  );
}
