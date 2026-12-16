"use client";

import { useEffect, useRef, useState } from "react";
import { useAtomValue } from "jotai";
import {
  checkForUpdate,
  installUpdate,
  restartBlockers,
  type AvailableUpdate,
  type RestartBlocker,
} from "@/lib/tauri/updates";
import { tauriErrorDetail } from "@/lib/utils/dispatchTauriError";
import { openUrl } from "@tauri-apps/plugin-opener";
import { relaunch } from "@tauri-apps/plugin-process";
import { getUpdateInstallPlan } from "@/app/components/updater/updateInstallPlan";
import { getVersion as getAppVersion } from "@tauri-apps/api/app";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";

import Dialog from "@/components/ui/Dialog";
import { Button } from "@/components/ui/button";

import {
  closeUpdateDialog,
  confirmUpdate,
  forcedProgressAtom,
  forcedStatusAtom,
  updateDialogOpenAtom,
  updateStore,
} from "./updateStore";
import BasicMarkdown from "./BasicMarkdown";
import { UPDATE_FAILED_FALLBACK } from "./checkForUpdates";
import { AUTO_RESTART_DELAY_MS, startRestartWhenDone } from "./autoRestart";
import {
  MOCK_TOTAL_BYTES,
  MOCK_UPDATE,
  MOCK_VERSION,
} from "./updateDialogMock";

/* Dev-only: the dev panel can force a state, and the preview data lives in
 * updateDialogMock.ts. Every read sits behind this gate, so the preview path
 * drops out of production builds. */
const IS_DEV = process.env.NODE_ENV === "development";

/* Unified update dialog replacing the previous UpdateDownloadDialog +
 * CheckForUpdateDialog pair. One centred Dialog card; the lifecycle states
 * share it:
 *
 *   checking → available → downloading → installing → restarting
 *                                                   ↘ waiting (something would be lost)
 *   no-update / error  (terminal branches)
 *   complete           (only when the automatic relaunch failed: Restart App)
 *
 * The dialog is self-contained: re-runs the Rust check_for_update on open,
 * drives install_update internally, and once the update is installed asks
 * Rust (`restart_blockers`) whether a restart would cut anything off. Nothing
 * → "Restarting…" and relaunch() by itself. Something (a recording, an open
 * editor, files moving) → the user picks "Restart when done" or "Restart now".
 * Windows never reaches this: its installer closes the app and starts the
 * new version itself. The store atom (updateDialogOpenAtom)
 * is the only external trigger — auto-mount via UpdateChecker →
 * checkForUpdates → store, manual mount via TopBarLogoMenu setting the
 * atom directly. */

type Status =
  | "checking"
  | "available"
  | "no-update"
  | "downloading"
  | "installing"
  | "restarting"
  | "waiting"
  | "complete"
  | "error";

function formatBytes(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(2);
}

/* Eases a numeric value from its previous setting to a new target over
 * `durationMs` using a cubic ease-out curve. Drives the progress bar +
 * percentage display so users see continuous motion between the
 * coarse byte progress emitted by Rust's install_update (chunks
 * arrive at network cadence, often hundreds of ms apart and large
 * enough that a naive bind to `downloadProgress` makes the bar tick in
 * visible jumps). The hook holds the in-flight value in a ref so that
 * a new target arriving mid-animation continues from the actual
 * rendered value, never snapping. */
function useSmoothNumber(target: number, durationMs = 450): number {
  const [value, setValue] = useState(target);
  const valueRef = useRef(target);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const start = valueRef.current;
    const end = target;
    if (start === end) return;

    const startTime =
      typeof performance !== "undefined" ? performance.now() : Date.now();

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      const next = start + (end - start) * eased;
      valueRef.current = next;
      setValue(next);
      if (t < 1) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        valueRef.current = end;
        setValue(end);
      }
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [target, durationMs]);

  return value;
}

/* A thin accent bar on a muted track. The fill follows the smoothed
 * progress, so the bar and the percentage share one motion. */
function ProgressBar({ progress }: { progress: number }) {
  const clamped = Math.max(0, Math.min(100, progress));
  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clamped)}
      className="h-1.5 w-full overflow-hidden rounded-full bg-drive-muted"
    >
      <div
        className="h-full rounded-full bg-drive-accent"
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}

function Spinner({ testId }: { testId?: string }) {
  return (
    <div
      className="flex w-full items-center justify-center py-2"
      role="status"
      aria-live="polite"
      data-testid={testId}
    >
      <Loader2
        aria-hidden="true"
        className="size-6 animate-spin text-drive-accent motion-reduce:animate-none"
      />
    </div>
  );
}

export default function UpdateDialog() {
  const open = useAtomValue(updateDialogOpenAtom, { store: updateStore });

  const [status, setStatus] = useState<Status>("checking");
  const [errorDetail, setErrorDetail] = useState<string>("");
  const [update, setUpdate] = useState<AvailableUpdate | null>(null);
  const [currentVersion, setCurrentVersion] = useState<string>("");
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [installProgress, setInstallProgress] = useState(0);
  const [downloadedBytes, setDownloadedBytes] = useState(0);
  const [totalBytes, setTotalBytes] = useState(0);
  const [blockers, setBlockers] = useState<RestartBlocker[]>([]);

  // Refs mirror the byte counters so the install progress callback
  // doesn't capture stale closures across rerenders.
  const downloadedBytesRef = useRef(0);
  const totalBytesRef = useRef(0);

  /* --- Dev override layer ---
   *
   * UpdateDialogDevPanel can flip these atoms to preview any lifecycle
   * state without an actual update sitting on the server. The handlers
   * and state machine below still read the REAL state (`status`,
   * `update`, etc.) so clicking through doesn't try to install a fake
   * release. The render-time conditionals further down use the
   * `effective*` derivations instead, so the dialog renders whichever
   * state was forced. Stripped at build time when NODE_ENV !==
   * "development" because every read sits inside an IS_DEV gate. */
  const forcedStatus = useAtomValue(forcedStatusAtom, { store: updateStore });
  const forcedProgress = useAtomValue(forcedProgressAtom, {
    store: updateStore,
  });
  const devForced = IS_DEV ? forcedStatus : null;

  const effectiveStatus: Status = devForced ?? status;
  const effectiveUpdate: AvailableUpdate | null =
    devForced === "available" || devForced === "downloading"
      ? MOCK_UPDATE
      : update;
  const effectiveDownloadProgress =
    devForced === "downloading" ? forcedProgress : downloadProgress;
  const effectiveInstallProgress =
    devForced === "installing" ? forcedProgress : installProgress;
  const effectiveDownloadedBytes =
    devForced === "downloading"
      ? Math.round((MOCK_TOTAL_BYTES * forcedProgress) / 100)
      : downloadedBytes;
  const effectiveTotalBytes =
    devForced === "downloading" ? MOCK_TOTAL_BYTES : totalBytes;
  const effectiveCurrentVersion = devForced
    ? currentVersion || MOCK_VERSION
    : currentVersion;

  // Smoothed progress value drives both the bar fill AND the percent
  // label so they share one motion. Choose which raw progress feeds
  // the hook based on whichever lifecycle phase is active; the hook
  // continues from its current rendered value when the target swaps,
  // so the installing phase picks up where downloading left off.
  const targetProgress =
    effectiveStatus === "downloading"
      ? effectiveDownloadProgress
      : effectiveStatus === "installing"
        ? effectiveInstallProgress
        : 0;
  const smoothProgress = useSmoothNumber(targetProgress);
  const smoothBytes = useSmoothNumber(effectiveDownloadedBytes);

  // Once the user clicks Update, the dialog is non-dismissable until the
  // install lifecycle ends. Dev overrides also flip this so the close
  // button hides while previewing the downloading / installing states.
  const isInProgress =
    effectiveStatus === "downloading" ||
    effectiveStatus === "installing" ||
    effectiveStatus === "restarting" ||
    effectiveStatus === "waiting" ||
    effectiveStatus === "complete";

  // The card is a reload-safe dialog except while an install would be cut
  // off. Dialog takes no attributes, so a marker inside it finds the card.
  // A callback ref, because the card mounts a pass after this component.
  const markReloadSafe = (marker: HTMLSpanElement | null) => {
    const card = marker?.closest('[role="dialog"]');
    if (!card) return;
    if (isInProgress) card.removeAttribute("data-reload-safe");
    else card.setAttribute("data-reload-safe", "");
  };

  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    const run = async () => {
      setStatus("checking");
      setUpdate(null);
      setErrorDetail("");
      setDownloadProgress(0);
      setInstallProgress(0);
      setDownloadedBytes(0);
      setTotalBytes(0);

      try {
        const [u, ver] = await Promise.all([
          checkForUpdate(),
          getAppVersion().catch(() => ""),
        ]);
        if (cancelled) return;
        setCurrentVersion(ver || "");
        if (u) {
          setUpdate(u);
          setStatus("available");
        } else {
          setStatus("no-update");
        }
      } catch {
        if (!cancelled) setStatus("error");
      }
    };

    run();
    return () => {
      cancelled = true;
    };
  }, [open]);

  const resetAndClose = () => {
    if (isInProgress) return;
    closeUpdateDialog();
    confirmUpdate(false);
  };

  // Relaunch, falling back to the manual Restart App button if it fails.
  const restartNow = async () => {
    try {
      await relaunch();
    } catch (err) {
      console.error("Restart failed:", err);
      setStatus("complete");
      toast.error("Unable to restart the app. Please restart manually.");
    }
  };

  // "Restarting…" for a moment, then relaunch without a button press.
  const restartShortly = () => {
    setStatus("restarting");
    setTimeout(() => {
      void restartNow();
    }, AUTO_RESTART_DELAY_MS);
  };

  // The update is installed. Rust says whether a restart now would cut
  // anything off; a question it cannot answer counts as nothing in the way.
  const afterInstall = async () => {
    const now = await restartBlockers().catch(() => [] as RestartBlocker[]);
    if (now.length === 0) {
      restartShortly();
      return;
    }
    setBlockers(now);
    setStatus("waiting");
  };

  // "Restart when done": the dialog goes away and the app restarts by itself
  // once Rust reports nothing in the way.
  const handleRestartWhenDone = () => {
    closeUpdateDialog();
    toast.success("Update installed", {
      description: "Hippius will restart by itself when this finishes.",
    });
    void startRestartWhenDone({
      getBlockers: restartBlockers,
      restart: restartNow,
    });
  };

  // The install step reports no progress of its own — Rust's `install_update`
  // streams download bytes and then blocks through the install. We fake a
  // 5-phase progress so the user sees forward motion before the relaunch.
  const simulateInstallation = async () => {
    const phases = [20, 40, 60, 80, 100];
    for (const phase of phases) {
      await new Promise((r) => setTimeout(r, 500));
      setInstallProgress(phase);
    }
    await afterInstall();
  };

  const handleUpdateNow = async () => {
    if (!update) return;

    const plan = getUpdateInstallPlan(update);
    if (plan.kind === "manual") {
      try {
        await openUrl(plan.url);
        closeUpdateDialog();
      } catch (err) {
        console.error("Could not open the release page:", err);
        setErrorDetail(plan.hint);
        setStatus("error");
      }
      return;
    }

    try {
      setStatus("downloading");
      setDownloadProgress(0);
      setInstallProgress(0);
      setDownloadedBytes(0);
      setTotalBytes(0);
      downloadedBytesRef.current = 0;
      totalBytesRef.current = 0;

      // Rust reports CUMULATIVE bytes, not per-chunk deltas, so this assigns
      // rather than accumulating. There is no "Started"/"Finished" pair
      // either: the first message starts the bar and the awaited promise
      // resolving is what ends it.
      await installUpdate(({ bytesDone, bytesTotal }) => {
        if (bytesTotal != null && bytesTotal !== totalBytesRef.current) {
          totalBytesRef.current = bytesTotal;
          setTotalBytes(bytesTotal);
        }
        downloadedBytesRef.current = bytesDone;
        setDownloadedBytes(bytesDone);
        const pct =
          totalBytesRef.current > 0
            ? (bytesDone / totalBytesRef.current) * 100
            : 0;
        setDownloadProgress(Math.min(Math.round(pct), 100));
      });

      setDownloadProgress(100);
      setStatus("installing");
      await simulateInstallation();
    } catch (err) {
      console.error("Update failed:", err);
      // `updates.rs` owns every sentence this can carry — including the
      // manual-install instruction and the release-page link for the running
      // channel. Show it verbatim; do not restate it or add a second flow.
      // An IPC transport failure carries no message and keeps the fallback.
      const detail = tauriErrorDetail(err);
      setErrorDetail(detail);
      setStatus("error");
      // The dialog now says it (title and sentence), so no toast repeats it.
    }
  };

  const handleRestart = async () => {
    try {
      await relaunch();
    } catch (err) {
      console.error("Restart failed:", err);
      toast.error("Unable to restart the app. Please restart manually.");
    }
  };

  const handleRetryCheck = async () => {
    setStatus("checking");
    setUpdate(null);
    setErrorDetail("");
    try {
      const [u, ver] = await Promise.all([
        checkForUpdate(),
        getAppVersion().catch(() => ""),
      ]);
      setCurrentVersion(ver || "");
      if (u) {
        setUpdate(u);
        setStatus("available");
      } else {
        setStatus("no-update");
      }
    } catch {
      setStatus("error");
    }
  };

  if (!open) return null;

  const title = (() => {
    switch (effectiveStatus) {
      case "checking":
        return "Checking for updates";
      case "available":
        return "Update available";
      case "downloading":
        return "Downloading the update";
      case "installing":
        return "Installing the update";
      case "restarting":
        return "Restarting Hippius";
      case "waiting":
        return "Update installed";
      case "complete":
        return "Update installed";
      case "no-update":
        return "You are up to date";
      case "error":
        return "Something went wrong";
    }
  })();

  const installPlan = effectiveUpdate
    ? getUpdateInstallPlan(effectiveUpdate)
    : { kind: "in-place" as const };

  const subtitle = (() => {
    switch (effectiveStatus) {
      case "available":
        return installPlan.kind === "manual"
          ? installPlan.hint
          : `Version ${effectiveUpdate?.version} is ready to install.`;
      case "no-update":
        return `Version ${effectiveCurrentVersion || "—"}. Check again later to stay current.`;
      case "error":
        return errorDetail || UPDATE_FAILED_FALLBACK;
      case "restarting":
        return "Hippius is restarting to finish the update.";
      case "waiting":
        return "Hippius needs to restart to finish the update.";
      case "complete":
        return "Restart Hippius to finish the update.";
      default:
        return undefined;
    }
  })();

  const cta = (() => {
    switch (effectiveStatus) {
      case "available":
        return {
          label: installPlan.kind === "manual" ? "Download" : "Update",
          onClick: handleUpdateNow,
        };
      case "waiting":
        return { label: "Restart when done", onClick: handleRestartWhenDone };
      case "complete":
        return { label: "Restart App", onClick: handleRestart };
      case "no-update":
        return { label: "Check Again", onClick: handleRetryCheck };
      case "error":
        return { label: "Try Again", onClick: handleRetryCheck };
      default:
        return null;
    }
  })();

  const footer = cta ? (
    <>
      {effectiveStatus === "waiting" && (
        <Button
          type="button"
          variant="plain"
          size="compact"
          onClick={() => void restartNow()}
        >
          Restart now
        </Button>
      )}
      <Button
        type="button"
        variant="primary"
        size="compact"
        onClick={cta.onClick}
      >
        {cta.label}
      </Button>
    </>
  ) : undefined;

  return (
    <Dialog
      open={open}
      onClose={resetAndClose}
      // While the install runs there is no close button, only the title and
      // the progress; Escape and a click outside do nothing either.
      header={isInProgress ? "center" : "start"}
      title={title}
      // The failure's sentence is the body, so the card has no empty gap under
      // its title.
      subtitle={effectiveStatus === "error" ? undefined : subtitle}
      description={effectiveStatus === "error" ? subtitle : undefined}
      footer={footer}
      layer="top"
      onEscapeKeyDown={(e) => {
        if (isInProgress) e.preventDefault();
      }}
    >
      {/* Marks the card reload-safe while nothing is downloading, as before:
          a reload re-runs the startup update check, which opens this dialog
          again (useIdleWebviewReload). */}
      <span ref={markReloadSafe} hidden />

      {effectiveStatus === "checking" && <Spinner />}

      {effectiveStatus === "restarting" && (
        <>
          <Spinner testId="update-restarting" />
          <span className="sr-only">Restarting…</span>
        </>
      )}

      {effectiveStatus === "waiting" && (
        <ul
          className="flex w-full flex-col gap-1.5 text-body-03 text-drive-text"
          data-testid="update-restart-blockers"
        >
          {blockers.map((b) => (
            <li key={b.kind} className="flex items-start gap-2">
              <span
                aria-hidden="true"
                className="mt-[7px] inline-block size-1.5 shrink-0 rounded-full bg-drive-warning"
              />
              <span>{b.line}</span>
            </li>
          ))}
        </ul>
      )}

      {effectiveStatus === "available" && effectiveUpdate?.notes && (
        <div className="flex w-full flex-col gap-2">
          <span className="text-body-03 text-drive-text">Release notes</span>
          <div className="max-h-[220px] overflow-y-auto pr-1 text-body-03 text-drive-text-muted">
            <BasicMarkdown text={effectiveUpdate.notes} />
          </div>
        </div>
      )}

      {(effectiveStatus === "downloading" ||
        effectiveStatus === "installing") && (
        <div className="flex w-full flex-col gap-2">
          <div className="flex items-center justify-between text-body-03">
            <span className="text-drive-text">
              {effectiveStatus === "downloading" ? "Downloading" : "Installing"}
            </span>
            <span className="tabular-nums text-drive-accent-link">
              {Math.round(smoothProgress)}%
            </span>
          </div>
          <ProgressBar progress={smoothProgress} />
          {effectiveStatus === "downloading" && effectiveTotalBytes > 0 && (
            <p className="text-body-04 tabular-nums text-drive-text-muted">
              {formatBytes(smoothBytes)} MB / {formatBytes(effectiveTotalBytes)}{" "}
              MB
            </p>
          )}
        </div>
      )}

      {effectiveStatus === "available" && installPlan.kind === "in-place" && (
        <p className="text-body-04 text-drive-text-muted">
          Hippius restarts by itself when the update is installed.
        </p>
      )}
    </Dialog>
  );
}
