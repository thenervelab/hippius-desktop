"use client";

import React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useSetAtom } from "jotai";
import { CloudOff, History, RotateCw } from "lucide-react";

import { insightsSheetAtom } from "@/app/lib/global-atoms/sharesAtoms";
import { SHARES_INSIGHTS_PARAM } from "@/app/lib/linkActivity/linkActivity";
import {
  parseSharesHighlight,
  SHARES_HIGHLIGHT_PARAM,
} from "@/app/lib/utils/sharesPageLink";
import DashboardTitleWrapper from "@/components/dashboard-title-wrapper";
import { PAGE_INFO } from "@/components/dashboard-title-wrapper/pageInfo";
import SharedPageFrame, { SHARED_TITLE } from "@/components/page-sections/shared-drives/SharedPageFrame";
import PanelState from "@/components/ui/PanelState";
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
import Panel, { PanelRefresh } from "@/components/ui/Panel";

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
    <DashboardTitleWrapper mainText={SHARED_TITLE} info={PAGE_INFO.sharedLinks}>
      <SharedPageFrame tab="links">
        {!shareEnabled ? (
          <FeatureUnavailable />
        ) : (
          <div className="flex flex-col gap-3.5">
            {problem.kind === "partial" && !isLoading && <LinksNotice message={problem.message} onRetry={refresh} />}

            <Panel
              label="Your links"
              icon={<Icons.Link />}
              action={<PanelRefresh ariaLabel="Refresh shared links" onClick={refresh} />}
            >
              {/* Loading rows until both listings answered: rows shown
                  sooner would move when the other kind lands among them. */}
              {mergedRows.length > 0 && !isLoading ? (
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
                // The table's own headings over loading rows, so nothing
                // moves when the links arrive.
                <div aria-label="Loading shared links">
                  <ActiveSharesTable
                    rows={[]}
                    loading
                    onCopy={onCopy}
                    onRevoke={() => {}}
                    onChangeExpiry={onChangeExpiry}
                    onChangeFolderExpiry={onChangeFolderExpiry}
                    onReshareFolder={onReshareFolder}
                    busyToken={busyToken}
                    highlightedRowIds={highlightedRowIds}
                  />
                </div>
              ) : problem.kind === "blank" ? (
                <div role="alert">
                  <PanelState
                    icon={<CloudOff />}
                    tone="danger"
                    title="Couldn't load shared links"
                    description="The server didn't answer. Links you sent still work."
                  >
                    <Button type="button" variant="secondary" size="compact" onClick={refresh}>
                      <RotateCw className="size-4" aria-hidden />
                      Try again
                    </Button>
                  </PanelState>
                </div>
              ) : (
                <PanelState
                  icon={<Icons.Link />}
                  title="No shared links yet"
                  description='Choose "Share via link" on any file or folder, and its link shows up here.'
                />
              )}
            </Panel>

            {/* File links only: a folder link's revoked or expired state stays
                on its row above until the server drops it. */}
            {historyData && historyCount > 0 && (
              <Panel
                label="History"
                icon={<History />}
                action={
                  <>
                    <span className="text-body-04 text-drive-text-muted">
                      {`${historyCount} file ${historyCount === 1 ? "link" : "links"}, on this computer`}
                    </span>
                    <Button type="button" variant="secondary" size="xs" onClick={() => setClearAllOpen(true)}>
                      Clear all
                    </Button>
                  </>
                }
              >
                <HistoryTable rows={historyData} onRemove={onRemoveHistory} />
              </Panel>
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
        cancelText="Keep link"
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
