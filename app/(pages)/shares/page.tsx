"use client";

import React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useSetAtom } from "jotai";
import { Loader2, Trash2 } from "lucide-react";

import { SHARES_INSIGHTS_PARAM } from "@/app/lib/linkActivity/linkActivity";
import DashboardTitleWrapper from "@/components/dashboard-title-wrapper";
import SharedSectionTabs from "@/components/page-sections/shared-drives/SharedSectionTabs";
import ActiveSharesTable from "@/components/page-sections/shares/links/ActiveSharesTable";
import FeatureUnavailable from "@/components/page-sections/shares/links/FeatureUnavailable";
import HistoryTable from "@/components/page-sections/shares/links/HistoryTable";
import ReshareDoneDialog from "@/components/page-sections/shares/links/ReshareDoneDialog";
import SectionCard from "@/components/page-sections/shares/links/SectionCard";
import { useSharedLinkActions } from "@/components/page-sections/shares/links/useSharedLinkActions";
import { useSharedLinks } from "@/components/page-sections/shares/links/useSharedLinks";
import { Icons } from "@/components/ui";
import NoEntriesFound from "@/components/ui/NoEntriesFound";
import { Button } from "@/components/ui/button";
import { FramedDialog } from "@/components/ui/FramedDialog";
import { insightsSheetAtom } from "@/app/lib/global-atoms/sharesAtoms";
import { errorMessage } from "@/app/lib/utils/errorUtils";
import {
  parseSharesHighlight,
  SHARES_HIGHLIGHT_PARAM,
} from "@/app/lib/utils/sharesPageLink";
import { cn } from "@/lib/utils";

// Destructive accent — matches drive/DeleteConfirmationDialog so the
// "revoke this link" and "clear history" framed dialogs read as
// destructive (red frame border + red icon badge).
const DESTRUCTIVE_BG = "bg-[#fc7d73]";

// `useSearchParams` needs a Suspense boundary in a static export.
export default function MySharesPage() {
  return (
    <React.Suspense>
      <MySharesContent />
    </React.Suspense>
  );
}

function MySharesContent() {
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

  const { shareEnabled, data, folderData, historyData, mergedRows, isLoading, error } =
    useSharedLinks();
  const {
    pendingRevoke,
    setPendingRevoke,
    revokeBusy,
    confirmRevoke,
    busyToken,
    clearAllOpen,
    setClearAllOpen,
    confirmClearHistory,
    reshared,
    setReshared,
    onRemoveHistory,
    onChangeExpiry,
    onChangeFolderExpiry,
    onReshareFolder,
    onCopy,
  } = useSharedLinkActions(folderData);

  // Open the named link's Insights once the listing has it, then drop the
  // parameter so a reload or Back does not open it again. A link no longer
  // listed (revoked since) opens nothing.
  React.useEffect(() => {
    if (!insightsParam || !data) return;
    const row = data.find((r) => r.shareToken === insightsParam);
    if (row) openLinkInsights({ shareToken: row.shareToken, fileName: row.filename });
    router.replace("/shares");
  }, [insightsParam, data, openLinkInsights, router]);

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
            onClick={confirmClearHistory}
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
