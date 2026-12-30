"use client";

import React from "react";
import { Cloud, CloudOff, Users, type LucideIcon } from "lucide-react";

import StatusPill, { type StatusPillState } from "@/components/ui/StatusPill";
import type { DriveSharing } from "@/app/lib/hooks/useOwnedDriveSharing";
import { driveRowSharing } from "@/app/lib/shared-drives/driveRowSharing";
import type { DriveRole } from "@/app/lib/shared-drives/roles";
import { cn } from "@/lib/utils";
import { syncStateLabel, type FolderSyncState, type SyncState } from "@/app/lib/sync/syncState";

import DriveRoleChip, { driveChipVariants } from "../DriveRoleChip";
import { isCloudOnly, presenceLabel, type FolderRow } from "./folderRows";

/** A fact about a drive in a word or two: the sync state pill's shape, with an icon. */
export function DriveRowPill({
  icon: Icon,
  children,
  title,
  tone = "neutral",
}: {
  icon?: LucideIcon;
  children: React.ReactNode;
  title?: string;
  tone?: "neutral" | "accent";
}) {
  return (
    <span
      title={title}
      className={cn(
        "inline-flex h-[19px] shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-[7px] text-[10px] font-semibold leading-none tracking-[-0.2px]",
        tone === "accent"
          ? "bg-drive-accent/10 text-drive-accent-link"
          : "bg-drive-method text-drive-text-account",
      )}
    >
      {Icon && <Icon aria-hidden className="size-3 shrink-0" strokeWidth={1.75} />}
      {children}
    </span>
  );
}

/**
 * Whether a drive is shared, and which way. Somebody else's drive says
 * "Shared with you" and, once the membership listing has answered, what this
 * account may do in it: the role is never guessed, and the pill does not wait
 * for it, or the row would change its meaning a moment after it was drawn.
 * One this account shared says how far it has gone.
 */
export function SharedMark({
  row,
  role,
  sharing: driveSharing,
}: {
  row: FolderRow;
  role?: DriveRole;
  sharing?: DriveSharing;
}) {
  const sharing = driveRowSharing({
    ownerSs58: row.ownerSs58,
    role,
    memberCount: driveSharing?.memberCount,
    liveInviteCount: driveSharing?.liveInviteCount,
    totalInviteCount: driveSharing?.totalInviteCount,
  });
  if (!sharing.isShared) return null;

  if (sharing.direction === "with-me") {
    return (
      <>
        <DriveRowPill icon={Users} tone="accent" title={sharing.title ?? undefined}>
          Shared with you
        </DriveRowPill>
        {role && <DriveRoleChip role={role} />}
      </>
    );
  }
  return (
    <DriveRowPill icon={Users} title={sharing.title ?? undefined}>
      {sharing.label}
    </DriveRowPill>
  );
}

/**
 * Where a drive that is not on this computer is. `CloudOff` for one synced
 * nowhere right now, `Cloud` for one another device keeps up to date.
 */
export function PresenceMark({ row }: { row: FolderRow }) {
  if (!isCloudOnly(row.presence)) return null;
  return (
    <DriveRowPill icon={row.presence === "not-synced-here" ? CloudOff : Cloud}>
      {presenceLabel(row)}
    </DriveRowPill>
  );
}

/** Which tint each state takes: green done, blue moving, amber waiting, red the user's turn. */
function pillState(state: SyncState): StatusPillState | null {
  switch (state.kind) {
    case "upToDate":
      return { kind: "synced" };
    case "syncing":
      return { kind: "active" };
    case "paused":
    case "offline":
      return { kind: "pending" };
    case "needsSignIn":
    case "storageFull":
    case "failed":
      return { kind: "error" };
    case "noFolders":
      return null;
  }
}

/**
 * The sync state of a drive on this computer, as Rust decides it
 * (`get_sync_state`): "Up to date", "Syncing 12 files", "Paused",
 * "3 can't sync". Before Rust has answered for this drive only what the
 * drive's own status already says is shown (paused, or could not start),
 * never a guess that it is syncing.
 */
export function SyncStateMark({ row, folder }: { row: FolderRow; folder?: FolderSyncState }) {
  if (row.presence !== "on-this-device") return null;
  const state: SyncState | null = folder
    ? folder.state
    : row.status === "paused"
      ? { kind: "paused" }
      : row.status === "error"
        ? { kind: "failed", files: 0 }
        : null;
  if (!state) return null;
  const pill = pillState(state);
  if (!pill) return null;
  return <StatusPill tinted state={pill} label={syncStateLabel(state)} />;
}

/** The chip on an own drive where ownership needs saying. Same pill as the role chips. */
export function OwnerChip() {
  return (
    <span title="You own this drive" className={driveChipVariants({ tone: "neutral" })}>
      Owner
    </span>
  );
}
