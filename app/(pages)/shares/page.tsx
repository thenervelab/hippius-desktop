"use client";

import React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useSetAtom } from "jotai";
import { CloudOff, RotateCw, Trash2 } from "lucide-react";

import { insightsSheetAtom } from "@/app/lib/global-atoms/sharesAtoms";
import { SHARES_INSIGHTS_PARAM } from "@/app/lib/linkActivity/linkActivity";
import {
  parseSharesHighlight,
  SHARES_HIGHLIGHT_PARAM,
} from "@/app/lib/utils/sharesPageLink";
import DashboardTitleWrapper from "@/components/dashboard-title-wrapper";
import SharedPageFrame, { SHARED_TITLE } from "@/components/page-sections/shared-drives/SharedPageFrame";
import SharedState, { SHARED_LIST_CARD } from "@/components/page-sections/shared-drives/SharedState";
import ActiveSharesTable from "@/components/page-sections/shares/links/ActiveSharesTable";
import FeatureUnavailable from "@/components/page-sections/shares/links/FeatureUnavailable";
import HistoryTable from "@/components/page-sections/shares/links/HistoryTable";
import { linkListProblem } from "@/components/page-sections/shares/links/linkListProblem";
import LinksNotice from "@/components/page-sections/shares/links/LinksNotice";
import ReshareDoneDialog from "@/components/page-sections/shares/links/ReshareDoneDialog";
import { useSharedLinkActions } from "@/components/page-sections/shares/links/useSharedLinkActions";
import { useSharedLinks } from "@/components/page-sections/shares/links/useSharedLinks";
import { Icons } from "@/components/ui";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import RefreshButton from "@/components/ui/refresh-button";
import { SkeletonTableRow, Table, TBody } from "@/components/ui/table";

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

  const {
    shareEnabled,
    data,
    folderData,
    historyData,
    mergedRows,
    isLoading,
    filesError,
    foldersError,
    refresh,
  } = useSharedLinks();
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

  const problem = linkListProblem(
    { failed: Boolean(filesError), hasData: data !== undefined },
    { failed: Boolean(foldersError), hasData: folderData !== undefined },
    mergedRows.length,
  );
  const historyCount = historyData?.length ?? 0;

  return (
    <DashboardTitleWrapper mainText={SHARED_TITLE}>
      <SharedPageFrame
        tab="links"
        controls={
          shareEnabled ? (
            <RefreshButton
              ariaLabel="Refresh shared links"
              className="size-8 border-drive-chip-border bg-drive-raised hover:bg-drive-row-active dark:border-drive-chip-border dark:bg-drive-raised dark:hover:bg-drive-row-active"
              iconClassName="size-4"
              onClick={refresh}
            />
          ) : undefined
        }
      >
        {!shareEnabled ? (
          <FeatureUnavailable />
        ) : (
          <div className="flex flex-col gap-3">
            {problem.kind === "partial" && <LinksNotice message={problem.message} onRetry={refresh} />}

            {mergedRows.length > 0 ? (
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
            ) : isLoading ? (
              <div className={SHARED_LIST_CARD} aria-busy="true" aria-label="Loading shared links">
                <Table className="table-fixed">
                  <TBody>
                    <SkeletonTableRow rows={8} columns={5} showBorders={false} />
                  </TBody>
                </Table>
              </div>
            ) : problem.kind === "blank" ? (
              <div className={SHARED_LIST_CARD} role="alert">
                <SharedState
                  icon={<CloudOff />}
                  tone="danger"
                  title="Couldn't load shared links"
                  description="The server didn't answer. Links you sent still work."
                >
                  <Button type="button" variant="secondary" size="compact" onClick={refresh}>
                    <RotateCw className="size-4" aria-hidden />
                    Try again
                  </Button>
                </SharedState>
              </div>
            ) : (
              <div className={SHARED_LIST_CARD}>
                <SharedState
                  icon={<Icons.Link />}
                  title="No shared links yet"
                  description='Choose "Share via link" on any file or folder, and its link shows up here.'
                />
              </div>
            )}

            {/* File links only: a folder link's revoked or expired state stays
                on its row above until the server drops it. */}
            {historyData && historyCount > 0 && (
              <section aria-labelledby="shared-links-history" className="mt-5">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-3 pl-1">
                  <div className="flex min-w-0 items-baseline gap-2">
                    <h2 id="shared-links-history" className="text-body-02 text-drive-text">
                      History
                    </h2>
                    <span className="text-body-04 text-drive-text-muted">
                      {`${historyCount} file ${historyCount === 1 ? "link" : "links"}, on this computer`}
                    </span>
                  </div>
                  <Button
                    type="button"
                    variant="destructiveSoft"
                    size="mini"
                    onClick={() => setClearAllOpen(true)}
                  >
                    <Trash2 className="size-3.5" aria-hidden />
                    Clear all
                  </Button>
                </div>
                <HistoryTable rows={historyData} onRemove={onRemoveHistory} />
              </section>
            )}
          </div>
        )}
      </SharedPageFrame>

      <ConfirmDialog
        open={pendingRevoke !== null}
        onOpenChange={(open) => {
          if (!open) setPendingRevoke(null);
        }}
        variant="danger"
        title="Revoke this link?"
        description="Anyone with the link will lose access immediately. This can't be undone."
        confirmText="Revoke link"
        onConfirm={confirmRevoke}
        isLoading={revokeBusy}
      />

      <ReshareDoneDialog outcome={reshared} onClose={() => setReshared(null)} onCopy={onCopy} />

      <ConfirmDialog
        open={clearAllOpen}
        onOpenChange={setClearAllOpen}
        variant="danger"
        title="Clear all share history?"
        description={`This removes ${historyCount} ${historyCount === 1 ? "entry" : "entries"} from this computer. The links have already ended.`}
        confirmText="Clear history"
        onConfirm={confirmClearHistory}
      />
    </DashboardTitleWrapper>
  );
}
