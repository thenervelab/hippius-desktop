"use client";

import React, { useCallback, useState } from "react";
import { useAtomValue } from "jotai";

import CustomTooltip2 from "@/components/ui/CustomTooltip2";
import StatusPill, { type StatusPillState } from "@/components/ui/StatusPill";

import { hasActionableFailures } from "../lib/sync/actionableFailures";
import {
  syncEngineHealthAtom,
  CONNECTIVITY_STATUS_LABELS,
} from "../lib/store/syncAtoms";
import type { FileProgress, SyncSnapshot } from "../lib/types/syncSnapshot";
import SyncStatusFooter from "./SyncStatusFooter";
import SyncStatusHeader from "./SyncStatusHeader";
import SyncStatusList from "./SyncStatusList";
import SyncStatusMini from "./SyncStatusMini";
import SyncStatusTooltip from "./SyncStatusTooltip";
import { selectLiveTransferBytes } from "./syncStatusDialogLogic";
import {
  formatCompactBytes,
  getHeaderBadgeText,
  getPanelTitle,
  getPreparingText,
  getStatusTone,
} from "./syncStatusText";
import { useShowQueuedFileInFolder } from "./useShowQueuedFileInFolder";
import { useSyncStatusProgress } from "./useSyncStatusProgress";

interface SyncStatusDialogProps {
  snapshot: SyncSnapshot;
  open: boolean;
  onClose?: () => void;
  /**
   * Render the compact ring ({@link SyncStatusMini}) instead of the panel:
   * what the sidebar shows once the user has closed the panel with the ✕.
   * See {@link syncWidgetMinimizedAtom}.
   */
  minimized?: boolean;
  /** Invoked when the ring is clicked: brings the panel back. */
  onExpand?: () => void;
}

/**
 * The sync status panel: works out the state from the snapshot and hands it
 * to its parts (`SyncStatusHeader`, `SyncStatusList`, `SyncStatusFooter`, or
 * `SyncStatusMini` while minimized). Where it sits is up to the hosts of
 * `SyncStatusHandler`.
 *
 * Collapsed it is the 46px header with the overall state as a pill. Open, the
 * files are listed and the pill moves to the footer, beside the bytes, speed
 * and time left. Once the sync has ended the title says how, and an open panel
 * has no footer.
 */
const SyncStatusDialog: React.FC<SyncStatusDialogProps> = ({
  snapshot,
  open,
  onClose,
  minimized = false,
  onExpand,
}) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const engineHealth = useAtomValue(syncEngineHealthAtom);
  const showInFolder = useShowQueuedFileInFolder();

  const isUnhealthy = engineHealth.status !== "connected";
  const connectivityLabel =
    CONNECTIVITY_STATUS_LABELS[
      engineHealth.status as keyof typeof CONNECTIVITY_STATUS_LABELS
    ] ?? "Disconnected";

  const isInProgress = snapshot.isActive;
  const isRetrying = !snapshot.isActive && snapshot.retryInSecs > 0;
  const isCompleted =
    !snapshot.isActive &&
    !isRetrying &&
    (snapshot.completedFiles > 0 || snapshot.failedFiles > 0);
  const hasFailed =
    (hasActionableFailures(snapshot) && isCompleted) || isRetrying;
  const effectiveCompleted = snapshot.effectiveCompleted;
  const effectiveInProgress = snapshot.effectiveInProgress;
  const isPreparing = snapshot.widgetState === "preparing";
  const tone = getStatusTone({
    isUnhealthy,
    hasFailed,
    isComplete: effectiveCompleted || isCompleted,
  });
  const canExpand = snapshot.files.length > 0 || Boolean(snapshot.lastError);

  const { smoothedPercent, etaSeconds, speedBytesPerSec, retryCountdown } =
    useSyncStatusProgress(snapshot);

  const toggleExpanded = useCallback(() => {
    if (!canExpand) return;
    setIsExpanded((previous) => !previous);
  }, [canExpand]);

  if (!open) return null;

  // Render the "Preparing sync…" state even with no files yet. During the
  // preparing window (Rust marks `widgetState="preparing"` + `widgetVisible` the
  // moment a folder is added, before the engine has built the plan) the snapshot
  // has `totalFiles === 0` and is not yet in-progress/retrying/completed — so
  // without the `!isPreparing` guard this early-return swallowed the preparing
  // card entirely and the widget only appeared once files populated (the
  // "widget takes 5-10s to show after adding a folder" report). `isPreparing`
  // is driven by `widgetState`, which the handler already gates `widgetVisible`
  // on, so this can't render a stray empty card outside a real preparing window.
  if (
    snapshot.totalFiles === 0 &&
    !isInProgress &&
    !isRetrying &&
    !isCompleted &&
    !isPreparing
  ) {
    return null;
  }

  const isDone = effectiveCompleted || isCompleted;
  // Null in the early window before bytesExpected is known: the pill then
  // says Pending rather than a 0% nobody has measured.
  const displayPercentage = isDone ? 100 : smoothedPercent;
  const statusText = getHeaderBadgeText(
    snapshot,
    retryCountdown,
    isUnhealthy ? connectivityLabel : "Connected",
  );

  // Built from the same percentage, tone and text as the panel, so the ring
  // and the panel can never disagree.
  if (minimized) {
    return (
      <SyncStatusMini
        percentage={displayPercentage}
        tone={tone}
        indeterminate={displayPercentage === null}
        statusText={statusText}
        onExpand={onExpand}
      />
    );
  }

  const isOpen = isExpanded && canExpand;
  const showLastError = isRetrying || hasFailed;

  // The byte readout and the speed only need the session to be in progress
  // with a known total. They must NOT also require an active-status file, or
  // they blink out during the all-pending/indexing seam and on every
  // encrypt→upload / file→file handoff (files queued or encrypting but none
  // momentarily in `inProgress`) even though the plan size is known and bytes
  // keep climbing (F-5, "speed only shows intermittently").
  // `selectLiveTransferBytes` returns null when bytesExpected===0, so there is
  // no misleading 0B/0B line; the speed additionally requires a positive
  // measured rate, so it only appears once a real transfer has been observed.
  const isTransferring =
    effectiveInProgress &&
    !isUnhealthy &&
    !hasFailed &&
    !isDone &&
    !isPreparing;

  const transferText = (() => {
    if (!isTransferring) return null;
    const bytes = selectLiveTransferBytes(snapshot);
    if (!bytes) return null;
    return `${formatCompactBytes(bytes.progress)}/${formatCompactBytes(bytes.expected)}`;
  })();

  const speedText =
    isTransferring && speedBytesPerSec !== null && speedBytesPerSec > 0
      ? `${formatCompactBytes(Math.round(speedBytesPerSec))}/s`
      : null;

  // The speed is retained across the encrypt→upload and file→file seams, so
  // the phase words stand in only while there is no rate yet (e.g. the first
  // encrypt before any upload). F-5.
  const phaseText = (() => {
    const has = (status: FileProgress["status"]) =>
      snapshot.files.some((file) => file.status === status);
    if (!isTransferring || has("inProgress")) return null;
    if (has("encrypting")) return "Encrypting";
    if (has("decrypting")) return "Decrypting";
    return null;
  })();

  const etaLeft = isTransferring ? etaSeconds : null;

  const pill = ((): { state: StatusPillState; label?: string } => {
    if (isUnhealthy) {
      return { state: { kind: "error" }, label: connectivityLabel };
    }
    if (isRetrying) {
      return {
        state: { kind: "error" },
        label: retryCountdown > 0 ? `Retry in ${retryCountdown}s` : "Retrying",
      };
    }
    if (hasFailed) return { state: { kind: "error" }, label: "Failed" };
    if (isDone) return { state: { kind: "synced" }, label: "Complete" };
    if (isPreparing) {
      return {
        state: { kind: "pending" },
        label: getPreparingText(snapshot) ?? "Preparing",
      };
    }
    if (displayPercentage === null) return { state: { kind: "pending" } };
    return { state: { kind: "progress", percent: displayPercentage } };
  })();

  const status = (
    <CustomTooltip2
      side="top"
      className="inline-flex shrink-0"
      tooltipContent={
        <SyncStatusTooltip
          statusText={statusText}
          lastError={showLastError ? snapshot.lastError : null}
          transferText={[transferText, speedText].filter(Boolean).join(", ") || null}
          etaSeconds={etaLeft}
          isPreparing={isPreparing}
        />
      }
    >
      <span className="inline-flex tabular-nums" data-testid="overall-progress-label">
        <StatusPill state={pill.state} label={pill.label} />
      </span>
    </CustomTooltip2>
  );

  // Once it has ended, well or not, the title says all the footer would.
  const showFooter = isUnhealthy || isRetrying || !(hasFailed || isDone);

  return (
    <section
      aria-label="Sync status"
      data-testid="sync-status-panel"
      className="pointer-events-auto flex w-[378px] max-w-full origin-bottom-right animate-widget-grow-0.3 flex-col overflow-hidden rounded-panel border border-drive-border bg-drive-overlay font-sans shadow-overlay motion-reduce:animate-none"
    >
      <SyncStatusHeader
        title={getPanelTitle(snapshot, { isRetrying, hasFailed, isDone, isPreparing })}
        status={status}
        canExpand={canExpand}
        isOpen={isOpen}
        onToggle={toggleExpanded}
        onClose={onClose}
      />
      {isOpen && (
        <SyncStatusList
          snapshot={snapshot}
          showLastError={showLastError}
          onShowInFolder={showInFolder}
        />
      )}
      {isOpen && showFooter && (
        <SyncStatusFooter
          status={status}
          transferText={transferText}
          activityText={speedText ?? phaseText}
          etaSeconds={etaLeft}
        />
      )}
    </section>
  );
};

export default SyncStatusDialog;
