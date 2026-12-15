"use client";

import { Button } from "@/components/ui";
import type { ShareProgress } from "@/app/lib/tauri/shares";
import { CANCEL, runningLabel } from "./copy";
import DialogFooter from "./DialogFooter";
import ItemLine from "./ItemLine";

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
    <>
      <ItemLine name={filename} />
      <div className="flex flex-col gap-3 py-2">
        <div className="flex items-baseline justify-between gap-2 text-body-03 text-drive-text-muted">
          <p>{runningLabel(progress?.phase)}</p>
          {pct !== null && <span className="tabular-nums text-drive-text">{pct}%</span>}
        </div>
        <ShareProgressBar pct={pct} />
      </div>
      <DialogFooter>
        <Button type="button" variant="secondary" size="xs" onClick={onCancel}>
          {CANCEL}
        </Button>
      </DialogFooter>
    </>
  );
}

/**
 * Share progress bar. Determinate when `pct` is a number (the percentage the
 * backend reported); a sweeping indeterminate placeholder otherwise. The two
 * modes share the same track, so the first report moves nothing.
 */
function ShareProgressBar({ pct }: { pct: number | null }) {
  return (
    <div
      className="relative h-1 w-full overflow-hidden rounded bg-drive-row-active"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      {...(pct !== null ? { "aria-valuenow": pct } : {})}
    >
      {pct !== null ? (
        <div
          className="h-full rounded bg-drive-accent transition-[width] duration-300"
          style={{ width: `${pct}%` }}
        />
      ) : (
        <div className="absolute inset-y-0 left-0 w-1/3 rounded bg-drive-accent animate-indeterminate-sweep" />
      )}
    </div>
  );
}

/** Percentage `0..100`, or `null` when progress is unknown (indeterminate). */
function sharePercent(progress?: ShareProgress): number | null {
  if (!progress || progress.bytesTotal <= 0) return null;
  return Math.min(100, Math.round((progress.bytesDone / progress.bytesTotal) * 100));
}
