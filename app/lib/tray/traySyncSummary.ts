import { hasActionableFailures } from "@/app/lib/sync/actionableFailures";
import type { SyncSnapshot } from "@/app/lib/types/syncSnapshot";
import { formatBytes } from "@/app/lib/utils/formatBytes";

/** Visual tone for the tray sync-summary row, driving its icon + accent color. */
export type TraySyncTone = "active" | "completed" | "failed" | "preparing";

export interface TraySyncSummary {
  tone: TraySyncTone;
  /** Overall progress, 0–100 (clamped/rounded). */
  percent: number;
  /** Short status word on the right ("In progress", "Complete", "Failed", …). */
  statusLabel: string;
  /** Secondary line: synced vs. remaining counts, or — when failed and every
   *  failed file shares one cause — the count plus that failure reason. */
  detail: string;
}

/**
 * The single failure reason shared by every failed file in the snapshot, or
 * `null` when there are none or they differ. A shared cause (e.g. every file
 * 402'd on the same out-of-credits error) is worth surfacing verbatim; mixed
 * causes stay a bare count so the line never implies one wrong reason. The
 * reason strings are authored in Rust (`FileFailureKindPayload::display_reason`)
 * and ride the snapshot's per-file `error` field — the FE never parses them.
 */
function sharedFailureReason(files: SyncSnapshot["files"]): string | null {
  const reasons = new Set<string>();
  for (const file of files) {
    if (file.status !== "error") continue;
    const reason = file.error?.trim();
    if (reason) reasons.add(reason);
  }
  return reasons.size === 1 ? [...reasons][0] : null;
}

/**
 * Map a {@link SyncSnapshot} to the tray popover's sync-progress summary, or
 * `null` when there is no activity worth surfacing (idle, no session) so the
 * caller renders nothing.
 *
 * This mirrors the sidebar `SyncStatusDialog` header logic (status word,
 * percent, "X of Y" counts) so the tray popover and the sidebar widget read the
 * same. It is a pure function — the tray popover is provider-free and calls it
 * directly — and is unit-tested in `__tests__/traySyncSummary.test.ts`.
 */
export function getTraySyncSummary(
  snapshot: SyncSnapshot,
): TraySyncSummary | null {
  const {
    widgetState,
    widgetVisible,
    totalFiles,
    effectiveInProgress,
    effectiveCompleted,
    failedFiles,
    statusVariant,
    overallPercent,
    syncedCount,
    deletedCount,
    actualTotal,
  } = snapshot;

  const isPreparing = widgetState === "preparing";
  // Show whenever the engine reports any session/activity. When fully idle
  // (no session, nothing completed/visible) the summary is hidden and the file
  // list shows directly under the heading.
  const hasActivity =
    isPreparing ||
    widgetVisible ||
    effectiveInProgress ||
    effectiveCompleted ||
    totalFiles > 0;
  if (!hasActivity) return null;

  const clampPercent = (n: number) => Math.max(0, Math.min(100, Math.round(n)));
  const completedTotal = syncedCount + deletedCount;
  const total = actualTotal;
  // Files neither finished nor failed yet.
  const remaining = Math.max(0, total - completedTotal - failedFiles);
  const plural = (n: number) => (n === 1 ? "" : "s");

  if (isPreparing) {
    // At startup the backend attaches a local-pending summary (on-disk files not
    // yet in the synced baseline) so the user sees the scope of pending work
    // immediately, not a bare "Preparing sync…". Absent for file-watcher cycles
    // — those instead carry the LIVE indexing counters (scan / remote-fetch
    // progress) so the detail line shows active work during a long scan.
    const pendingFiles = snapshot.preparingPendingFiles ?? 0;
    const detail = (() => {
      if (pendingFiles > 0) {
        return `${pendingFiles.toLocaleString()} file${plural(pendingFiles)} · ${formatBytes(snapshot.preparingPendingBytes ?? 0)} pending`;
      }
      const scanned = snapshot.preparingScannedFiles ?? 0;
      if (scanned > 0) {
        return `${scanned.toLocaleString()} file${plural(scanned)} scanned`;
      }
      const fetchTotal = snapshot.preparingFetchTotalEntries ?? 0;
      if (fetchTotal > 0) {
        const fetched = snapshot.preparingFetchedEntries ?? 0;
        return `${fetched.toLocaleString()} of ${fetchTotal.toLocaleString()} entries checked`;
      }
      return "Preparing sync…";
    })();
    return {
      tone: "preparing",
      percent: clampPercent(overallPercent),
      statusLabel: "Preparing",
      detail,
    };
  }

  // Same precedence as the sidebar widget: a failure outranks completion —
  // but only for failures Rust still counts as failures.
  const hasFailed =
    statusVariant === "error" ||
    (effectiveCompleted && hasActionableFailures(snapshot));
  if (hasFailed) {
    const countLine = `${failedFiles} of ${total} file${plural(total)} failed`;
    const reason = sharedFailureReason(snapshot.files);
    return {
      tone: "failed",
      percent: clampPercent(overallPercent),
      statusLabel: "Failed",
      detail: reason ? `${countLine} · ${reason}` : countLine,
    };
  }

  if (effectiveCompleted) {
    return {
      tone: "completed",
      percent: 100,
      statusLabel: "Complete",
      detail: `${completedTotal} of ${total} file${plural(total)} synced`,
    };
  }

  // In progress. Until a plan is known (total 0) show the preparing copy
  // rather than a misleading "0 of 0".
  return {
    tone: "active",
    percent: clampPercent(overallPercent),
    statusLabel: "In progress",
    detail:
      total > 0
        ? `${completedTotal} of ${total} synced · ${remaining} remaining`
        : "Preparing sync…",
  };
}

/** The popover's one-line sync status, beside the tabs. */
export interface TraySyncLine {
  /** `synced` reads green, `active` brand blue with a ring, `failed` red. */
  tone: "synced" | "active" | "failed";
  /** "All synced", "Uploading 2 · 64%", "Preparing…", "2 failed". */
  text: string;
  /** For the ring while active, 0 to 100. */
  percent: number;
  /** The fuller sentence, for the tooltip and screen readers. */
  detail: string;
  /** Active, but before a plan is known: "Preparing…". */
  preparing?: boolean;
}

/** Files neither finished nor failed yet, the count the summary's detail quotes. */
function remainingFiles(snapshot: SyncSnapshot): number {
  return Math.max(
    0,
    snapshot.actualTotal -
      snapshot.syncedCount -
      snapshot.deletedCount -
      snapshot.failedFiles,
  );
}

/**
 * The summary above, said in one short line for the tray popover's tabs
 * row. Idle reads as "All synced": nothing is waiting, which is the
 * question the line answers. Same precedence as the summary (a failure
 * outranks completion), because it is read from it.
 */
export function getTraySyncLine(snapshot: SyncSnapshot): TraySyncLine {
  const summary = getTraySyncSummary(snapshot);
  if (!summary || summary.tone === "completed") {
    return {
      tone: "synced",
      text: "All synced",
      percent: 100,
      detail: summary?.detail ?? "Everything is up to date",
    };
  }
  if (summary.tone === "failed") {
    const failed = snapshot.failedFiles;
    return {
      tone: "failed",
      text: failed > 0 ? `${failed.toLocaleString()} failed` : "Sync failed",
      percent: summary.percent,
      detail: summary.detail,
    };
  }
  if (summary.tone === "preparing" || snapshot.actualTotal === 0) {
    return {
      tone: "active",
      text: "Preparing…",
      percent: summary.percent,
      detail: summary.detail,
      preparing: true,
    };
  }
  const remaining = remainingFiles(snapshot);
  return {
    tone: "active",
    text:
      remaining > 0
        ? `Uploading ${remaining.toLocaleString()} · ${summary.percent}%`
        : `Uploading · ${summary.percent}%`,
    percent: summary.percent,
    detail: summary.detail,
  };
}

/** The tray icon's tooltip when there is nothing to say: the app's name. */
export const TRAY_TOOLTIP_NAME = "Hippius Drive";

/**
 * The tray icon's tooltip: the app's name and the state the popover's line
 * shows, so hovering the icon answers "is it synced?" without a click.
 * "Hippius Drive: up to date", "Hippius Drive: syncing 12 files",
 * "Hippius Drive: 3 files failed to sync". Read from the same line, so the
 * two never disagree.
 */
export function getTrayTooltip(snapshot: SyncSnapshot): string {
  const line = getTraySyncLine(snapshot);
  const plural = (n: number) => (n === 1 ? "file" : "files");
  if (line.tone === "synced") return `${TRAY_TOOLTIP_NAME}: up to date`;
  if (line.tone === "failed") {
    const failed = snapshot.failedFiles;
    return failed > 0
      ? `${TRAY_TOOLTIP_NAME}: ${failed.toLocaleString()} ${plural(failed)} failed to sync`
      : `${TRAY_TOOLTIP_NAME}: sync failed`;
  }
  if (line.preparing) return `${TRAY_TOOLTIP_NAME}: preparing to sync`;
  const remaining = remainingFiles(snapshot);
  return remaining > 0
    ? `${TRAY_TOOLTIP_NAME}: syncing ${remaining.toLocaleString()} ${plural(remaining)}`
    : `${TRAY_TOOLTIP_NAME}: syncing`;
}
