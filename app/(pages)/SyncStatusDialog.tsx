"use client";

import React, { useCallback, useState } from "react";
import { useAtomValue } from "jotai";

import { cn } from "@/lib/utils";

import { hasActionableFailures } from "../lib/sync/actionableFailures";
import {
  syncEngineHealthAtom,
  CONNECTIVITY_STATUS_LABELS,
} from "../lib/store/syncAtoms";
import type { SyncSnapshot } from "../lib/types/syncSnapshot";
import SyncStatusHeader from "./SyncStatusHeader";
import SyncStatusList from "./SyncStatusList";
import SyncStatusMini from "./SyncStatusMini";
import SyncStatusTooltip from "./SyncStatusTooltip";
import { selectLiveTransferBytes } from "./syncStatusDialogLogic";
import {
  formatCompactBytes,
  getHeaderBadgeText,
  getStatusTone,
} from "./syncStatusText";
import { useShowQueuedFileInFolder } from "./useShowQueuedFileInFolder";
import { useSyncStatusProgress } from "./useSyncStatusProgress";

interface SyncStatusDialogProps {
  snapshot: SyncSnapshot;
  open: boolean;
  onClose?: () => void;
  /**
   * Render the compact circular form ({@link SyncStatusMini}) instead of the
   * full card. Set when the sidebar is collapsed or the user minimized the
   * widget via the ✕ icon. See {@link syncWidgetMinimizedAtom}.
   */
  minimized?: boolean;
  /** Invoked when the minimized ring is clicked — expands back to full. */
  onExpand?: () => void;
  /**
   * Corner the collapse/expand grow animation anchors to: `bottom-left` for
   * the sidebar footer, `bottom-right` for the portal overlay (the default,
   * matching the old bottom-right widget).
   */
  expandOrigin?: "bottom-left" | "bottom-right";
}

/**
 * The sync status widget: works out the state from the snapshot and hands it
 * to its parts (`SyncStatusHeader`, `SyncStatusList`, or `SyncStatusMini`
 * while minimized). Where it sits is up to `SyncStatusHandler`.
 */
const SyncStatusDialog: React.FC<SyncStatusDialogProps> = ({
  snapshot,
  open,
  onClose,
  minimized = false,
  onExpand,
  expandOrigin = "bottom-right",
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

  // Match the previous version: drive both the circle and the label
  // from `smoothedPercent` directly so they can't disagree. When it's
  // null (the early window before bytesExpected is known), pass null
  // through so SyncQueueOverallProgress renders its indeterminate
  // state instead of showing "0%" alongside a 28%-pulsing circle.
  const displayPercentage =
    effectiveCompleted || isCompleted ? 100 : smoothedPercent;
  const headerBadgeText = getHeaderBadgeText(
    snapshot,
    retryCountdown,
    isUnhealthy ? connectivityLabel : "Connected",
  );

  // Compact circular form: shown when the sidebar is collapsed or the user
  // minimized the widget. Built after the percentage/tone/badge text so the
  // ring, its label, and the tooltip are driven by the exact same values as
  // the full card — they can never disagree.
  if (minimized) {
    return (
      <SyncStatusMini
        percentage={displayPercentage}
        tone={tone}
        indeterminate={displayPercentage === null}
        statusText={headerBadgeText}
        onExpand={onExpand}
        expandOrigin={expandOrigin}
      />
    );
  }

  const hasTransferringFile = snapshot.files.some(
    (file) => file.status === "inProgress",
  );
  const hasEncryptingFile = snapshot.files.some(
    (file) => file.status === "encrypting",
  );
  const hasDecryptingFile = snapshot.files.some(
    (file) => file.status === "decrypting",
  );

  const isSettled =
    isUnhealthy ||
    isRetrying ||
    hasFailed ||
    effectiveCompleted ||
    isCompleted ||
    isPreparing;

  // The byte readout (and now the speed suffix) only need the session to be in
  // progress with a known total — they must NOT also require an active-status
  // file, or they blink out during the all-pending/indexing seam and on every
  // encrypt→upload / file→file handoff (files queued or encrypting but none
  // momentarily in `inProgress`) even though the plan size is known and bytes
  // keep climbing (F-5, "speed only shows intermittently").
  // `selectLiveTransferBytes` returns null when bytesExpected===0, so the
  // genuine preparing phase (no total yet) still shows "Preparing" rather than a
  // misleading 0B/0B line; the speed suffix additionally requires a positive
  // measured rate, so it only appears once a real transfer has been observed.
  const showTransferBytes = !isSettled && effectiveInProgress;

  const compactTransferredText = (() => {
    // Startup window: before the engine's first session snapshot, show the
    // local-pending summary ("N files · X") the backend computed from the
    // on-disk-vs-baseline diff, so the user sees the scope of pending work
    // immediately instead of a bare "Preparing". Supersedes once the live
    // session takes over (widgetState leaves "preparing").
    if (isPreparing) {
      const f = snapshot.preparingPendingFiles ?? 0;
      if (f > 0) {
        const b = snapshot.preparingPendingBytes ?? 0;
        return `${f.toLocaleString()} file${f === 1 ? "" : "s"} · ${formatCompactBytes(b)}`;
      }
      // File-watcher cycles have no startup summary; show the LIVE
      // indexing counters instead ("1,234 files scanned" next to the
      // trailing "Preparing" label) so a long scan reads as active work.
      const scanned = snapshot.preparingScannedFiles ?? 0;
      if (scanned > 0) {
        return `${scanned.toLocaleString()} file${scanned === 1 ? "" : "s"} scanned`;
      }
      const fetchTotal = snapshot.preparingFetchTotalEntries ?? 0;
      if (fetchTotal > 0) {
        const fetched = snapshot.preparingFetchedEntries ?? 0;
        return `${fetched.toLocaleString()}/${fetchTotal.toLocaleString()} entries`;
      }
      return null;
    }
    if (!showTransferBytes) return null;
    const bytes = selectLiveTransferBytes(snapshot);
    if (!bytes) return null;
    return `${formatCompactBytes(bytes.progress)}/${formatCompactBytes(bytes.expected)}`;
  })();

  const compactTrailingText: React.ReactNode = (() => {
    if (isUnhealthy) {
      return (
        <span className="text-error-50 dark:text-[#ff857d]">
          {connectivityLabel}
        </span>
      );
    }
    if (isRetrying) {
      return (
        <span className="text-error-50 dark:text-[#ff857d]">
          {retryCountdown > 0 ? `Retry ${retryCountdown}s` : "Retrying"}
        </span>
      );
    }
    if (hasFailed) {
      return <span className="text-error-50 dark:text-[#ff857d]">Failed</span>;
    }
    if (effectiveCompleted || isCompleted) return "Complete";
    if (isPreparing) return "Preparing";

    // Show the speed whenever the session is actively transferring and we have
    // a real measured rate — gated on `showTransferBytes` (the same condition
    // the "X of Y bytes" line uses), NOT on `hasTransferringFile`. The smoothed
    // speed (`smoothedSpeedRef`) is retained across the encrypt→upload and
    // file→file seams where no file is momentarily in `inProgress`; the old
    // `hasTransferringFile` gate blanked the suffix on every one of those seams
    // even though bytes kept climbing (the reported "speed only shows
    // intermittently"). Falls through to the Encrypting/Decrypting labels only
    // when there is no positive rate yet (e.g. the initial encrypt before any
    // upload). F-5.
    if (
      showTransferBytes &&
      speedBytesPerSec !== null &&
      speedBytesPerSec > 0
    ) {
      return `${formatCompactBytes(Math.round(speedBytesPerSec))}/s`;
    }

    if (hasTransferringFile) return null;

    if (hasEncryptingFile) return "Encrypting";
    if (hasDecryptingFile) return "Decrypting";

    return null;
  })();

  const overallTooltip = (
    <SyncStatusTooltip
      statusText={headerBadgeText}
      tone={tone}
      lastError={isRetrying || hasFailed ? snapshot.lastError : null}
      etaSeconds={effectiveInProgress ? etaSeconds : null}
      isPreparing={isPreparing}
    />
  );

  return (
    <div
      onClick={(event: React.MouseEvent) => event.stopPropagation()}
      className={cn(
        "w-[239px]",
        // In the sidebar the rail animates its width with ease-in-out; use the
        // matched soft grow so the card settles in lockstep with the rail. The
        // portal overlay has no rail to track, so it keeps the standalone pop.
        expandOrigin === "bottom-left"
          ? "animate-widget-grow-soft-0.3 origin-bottom-left"
          : "animate-widget-grow-0.3 origin-bottom-right",
      )}
    >
      <div className="w-full overflow-hidden rounded-[12px] shadow-lg bg-[#d8d8d9] dark:bg-[#4b4b4c]">
        <SyncStatusHeader
          canExpand={canExpand}
          isExpanded={isExpanded}
          onToggle={toggleExpanded}
          onClose={onClose}
          percentage={displayPercentage}
          tone={tone}
          tooltipContent={overallTooltip}
          detailsStart={compactTransferredText}
          detailsEnd={compactTrailingText}
        />
        <SyncStatusList
          snapshot={snapshot}
          isExpanded={isExpanded}
          showLastError={isRetrying || hasFailed}
          onShowInFolder={showInFolder}
        />
      </div>
    </div>
  );
};

export default SyncStatusDialog;
