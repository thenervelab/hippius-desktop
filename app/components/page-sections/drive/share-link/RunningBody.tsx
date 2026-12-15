"use client";

import { Button } from "@/components/ui";
import type { ShareProgress } from "@/app/lib/tauri/shares";
import { CANCEL, LARGE_FILES_NOTE, runningLabel } from "./copy";

export default function RunningBody({
  filename,
  progress,
  onCancel,
}: {
  filename: string;
  progress?: ShareProgress;
  onCancel: () => void;
}) {
  const pct = sharePercent(progress);

  return (
    <div className="font-geist">
      <div className="mb-6 flex flex-col gap-3">
        <div className="flex items-baseline justify-between gap-2">
          <p className="text-sm font-medium text-grey-20 dark:text-grey-dark-800">
            {runningLabel(progress?.phase)}
          </p>
          {pct !== null && (
            <span className="font-mono text-sm font-medium tabular-nums text-primary-50">
              {pct}%
            </span>
          )}
        </div>

        <ShareProgressBar pct={pct} />

        <p
          className="break-all text-sm text-grey-20 dark:text-grey-dark-800"
          title={filename}
        >
          {filename}
        </p>
        <p className="text-xs text-grey-50 dark:text-grey-dark-600">
          {LARGE_FILES_NOTE}
        </p>
      </div>

      <Button
        type="button"
        variant="defaultStable"
        size="auto"
        onClick={onCancel}
        className="h-[52px] w-full rounded-[6px] text-base font-normal tracking-[-0.36px]"
      >
        {CANCEL}
      </Button>
    </div>
  );
}

/**
 * Share progress bar. Determinate when `pct` is a number (the future
 * backend-reported percentage); a sweeping indeterminate placeholder
 * otherwise. The two modes share the same track so wiring real progress
 * later needs no layout change.
 */
function ShareProgressBar({ pct }: { pct: number | null }) {
  return (
    <div
      className="relative h-2 w-full overflow-hidden rounded-full bg-blue-500/10"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      {...(pct !== null ? { "aria-valuenow": pct } : {})}
    >
      {pct !== null ? (
        <div
          className="h-full rounded-full bg-gradient-to-r from-blue-500 to-blue-600 transition-[width] duration-300"
          style={{ width: `${pct}%` }}
        />
      ) : (
        <div className="absolute inset-y-0 left-0 w-1/3 rounded-full bg-gradient-to-r from-blue-500 to-blue-600 animate-indeterminate-sweep" />
      )}
    </div>
  );
}

/** Percentage `0..100`, or `null` when progress is unknown (indeterminate). */
function sharePercent(progress?: ShareProgress): number | null {
  if (!progress || progress.bytesTotal <= 0) return null;
  return Math.min(100, Math.round((progress.bytesDone / progress.bytesTotal) * 100));
}
