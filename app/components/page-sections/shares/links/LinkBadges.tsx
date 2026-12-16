// The small state chips on Shared links rows.

import React from "react";

import type { FolderShareSummary } from "@/app/lib/tauri/shares";
import type { HistoryEndReason } from "@/app/lib/tauri/shareHistory";
import { PAUSED_BADGE, pausedTooltip } from "@/app/lib/utils/folderLinkPause";
import { cn } from "@/lib/utils";

export function HistoryStatusBadge({ reason }: { reason: HistoryEndReason }) {
  switch (reason) {
    case "expired":
      return <Badge tone="muted">Expired</Badge>;
    case "revoked_here":
      return <Badge tone="error">Revoked</Badge>;
    case "revoked_elsewhere":
      return <Badge tone="muted">Revoked elsewhere</Badge>;
  }
}

/** A folder link the server keeps off while its folder is in Trash. */
export function PausedBadge({ row }: { row: FolderShareSummary }) {
  return (
    <span title={pausedTooltip(row)} data-testid="folder-link-paused">
      <Badge tone="muted">{PAUSED_BADGE}</Badge>
      <span className="sr-only">{pausedTooltip(row)}</span>
    </span>
  );
}

const BADGE_TONES = {
  muted: "border-drive-border bg-drive-muted text-drive-text-muted",
  warning: "border-drive-warning/40 bg-drive-warning/10 text-drive-warning",
  error: "border-drive-danger/30 bg-drive-danger-soft text-drive-danger",
} as const;

export function Badge({ tone, children }: { tone: keyof typeof BADGE_TONES; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center rounded-[5px] border px-1.5 text-[10px] font-semibold uppercase leading-none tracking-[0.04em]",
        BADGE_TONES[tone],
      )}
    >
      {children}
    </span>
  );
}
