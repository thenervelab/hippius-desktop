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
  muted: "bg-drive-method text-drive-text-muted",
  warning: "bg-drive-banner-warning-bg text-drive-banner-warning-text",
  error: "bg-drive-danger-soft text-drive-danger",
} as const;

export function Badge({ tone, children }: { tone: keyof typeof BADGE_TONES; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center rounded-full px-[7px] text-[10px] font-semibold leading-none tracking-[-0.2px]",
        BADGE_TONES[tone],
      )}
    >
      {children}
    </span>
  );
}
