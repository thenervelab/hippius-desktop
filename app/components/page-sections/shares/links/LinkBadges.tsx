// The small state badges on Shared Links rows, and how an ended link reads.

import React from "react";

import type { FolderShareSummary } from "@/app/lib/tauri/shares";
import type { HistoryEndReason } from "@/app/lib/tauri/shareHistory";
import { PAUSED_BADGE, pausedTooltip } from "@/app/lib/utils/folderLinkPause";
import { cn } from "@/lib/utils";

export function historyEndedPhrase(reason: HistoryEndReason): string {
  switch (reason) {
    case "expired":      return "Expired";
    case "revoked_here": return "Revoked";
    case "revoked_elsewhere": return "Revoked elsewhere";
  }
}

export function HistoryStatusBadge({ reason }: { reason: HistoryEndReason }) {
  switch (reason) {
    case "expired":
      return <Badge tone="muted">Expired</Badge>;
    case "revoked_here":
      return <Badge tone="error">Revoked</Badge>;
    case "revoked_elsewhere":
      return <Badge tone="muted-italic">Revoked elsewhere</Badge>;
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

export function Badge({ tone, children }: { tone: "muted" | "muted-italic" | "error"; children: React.ReactNode }) {
  const base = "text-[10px] font-medium uppercase tracking-wide px-1.5 py-0.5 rounded shrink-0";
  const toneClass =
    tone === "error"
      ? "bg-error-100 text-error-50 dark:bg-error-50/20 dark:text-error-50"
      : tone === "muted-italic"
        ? "bg-grey-90 text-grey-30 italic dark:bg-black-400 dark:text-grey-dark-600"
        : "bg-grey-90 text-grey-30 dark:bg-black-400 dark:text-grey-dark-600";
  return <span className={cn(base, toneClass)}>{children}</span>;
}
