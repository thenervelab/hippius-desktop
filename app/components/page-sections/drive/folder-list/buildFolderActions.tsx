"use client";

import React from "react";
import {
  PauseCircle,
  PlayCircle,
  FolderMinus,
  CloudDownload,
  FolderSearch,
  FolderOpen,
  UserPlus,
} from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { fileManagerLabel } from "@/lib/utils/isMacPlatform";
import { tauriErrorMessage } from "@/lib/utils/dispatchTauriError";

import { Icons } from "@/components/ui";
import type { ActionItem } from "@/components/ui/alt-table/TableActionMenu";
import { resolveFolderMenuPlan } from "@/components/page-sections/settings/multi-folder-sync/folderMenuGating";
import { SHARED_DRIVES_ENABLED } from "@/app/lib/featureFlags";
import type { DriveRole } from "@/app/lib/shared-drives/roles";
import type { RemoteFolder, SyncFolder } from "@/app/lib/types/sync-folder";

import { starMenuItem, withStarItem } from "@/app/lib/starred/starMenu";

import type { FolderRow } from "./folderRows";
import { refuseSharedName } from "./refuseSharedName";

export interface FolderActionHandlers {
  onOpen?: (row: FolderRow) => void;
  onPause?: (folder: SyncFolder) => void;
  onResume?: (folder: SyncFolder) => void;
  onManageExclusions?: (folder: SyncFolder) => void;
  /** `mode` is "leave" for a member drive — see `folderMenuGating`. */
  onRemove?: (folder: SyncFolder, mode: "remove" | "leave") => void;
  onDeleteFromServer?: (folderName: string, folderId?: string) => void;
  onSyncRemote?: (folder: RemoteFolder) => void;
  onBrowseRemote?: (folder: RemoteFolder) => void;
  /** Selective-sync picker for a LOCAL drive. */
  /** Only offered while `SHARED_DRIVES_ENABLED`, and never on a member row. */
  onShareDrive?: (folder: SyncFolder) => void;
  /**
   * Whether the account's plan includes shared drives. Omitted means "not
   * known yet", which permits the item — see `resolveFolderMenuPlan`.
   */
  planSupportsSharedDrives?: boolean;
  /**
   * The viewer's role on this row's drive, when somebody shared it with them.
   * Lets a MANAGER reach the mint on a drive they do not own.
   */
  role?: DriveRole;
  /**
   * Share a drive that exists on the server but is not synced on this device.
   * Separate from `onShareDrive` only because the two branches hold different
   * folder shapes; both open the same modal.
   */
  onShareRemoteDrive?: (folder: RemoteFolder) => void;
  /**
   * Star / Unstar the whole drive, right after Open. Absent where the
   * surface does not offer it.
   */
  star?: {
    isStarred: (row: FolderRow) => boolean;
    onToggle: (row: FolderRow) => void;
  };
}

/**
 * The row menu, built once for every surface that shows the folder list.
 *
 * Lives outside `FolderList` because what a row may do depends on rules
 * that already have a home — above all `folderMenuGating`, where member
 * drives are protected. It lives outside the two call sites because the
 * Drive page and Settings show the same list, and a menu built twice is a
 * menu that drifts: that is how one surface ends up offering a member row
 * "Delete from Server", which the backend would key by the wrong identity.
 */
export function buildFolderActions(
  row: FolderRow,
  handlers: FolderActionHandlers,
): ActionItem[] {
  const star = handlers.star;
  return withGroupLines(
    withStarItem(
      buildFolderActionsWithoutStar(row, handlers),
      star ? starMenuItem(star.isStarred(row), () => star.onToggle(row)) : null,
    ),
  );
}

/** A line after Open, and one before the delete, as the design groups them. */
function withGroupLines(items: ActionItem[]): ActionItem[] {
  return items.map((item, i) =>
    item.variant === "destructive" || items[i - 1]?.itemTitle === "Open"
      ? { ...item, separatorBefore: true }
      : item,
  );
}

function buildFolderActionsWithoutStar(
  row: FolderRow,
  handlers: FolderActionHandlers,
): ActionItem[] {
  if (row.local) {
    const folder = row.local;
    const plan = resolveFolderMenuPlan(folder, {
      sharedDrivesEnabled: SHARED_DRIVES_ENABLED,
      planSupportsSharedDrives: handlers.planSupportsSharedDrives,
      role: handlers.role,
    });
    const items: ActionItem[] = [];

    if (handlers.onOpen) {
      items.push({
        icon: <Icons.FolderOpen className="size-4" />,
        itemTitle: "Open",
        onItemClick: () => handlers.onOpen?.(row),
      });
    }
    if (handlers.onPause || handlers.onResume) {
      const paused = folder.status === "paused";
      items.push({
        icon: paused ? <PlayCircle className="size-4" /> : <PauseCircle className="size-4" />,
        itemTitle: paused ? "Resume syncing" : "Pause syncing",
        onItemClick: () =>
          paused ? handlers.onResume?.(folder) : handlers.onPause?.(folder),
      });
    }
    // Reveal on disk. Only a local row has a path to reveal, which is why
    // it lives in this branch rather than beside the shared items.
    items.push({
      icon: <FolderOpen className="size-4" />,
      itemTitle: `Open in ${fileManagerLabel()}`,
      onItemClick: () => {
        void invoke("reveal_path_in_file_manager", { path: folder.localPath }).catch(
          (error: unknown) => {
            console.error("Failed to open in file manager:", error);
            toast.error(tauriErrorMessage(error));
          },
        );
      },
    });
    if (plan.showShareDrive && handlers.onShareDrive) {
      items.push({
        icon: <UserPlus className="size-4" />,
        itemTitle: "Share drive…",
        onItemClick: () => handlers.onShareDrive?.(folder),
      });
    }
    if (plan.showExclusions && handlers.onManageExclusions) {
      items.push({
        icon: <FolderMinus className="size-4" />,
        itemTitle: "Sync exclusions…",
        onItemClick: () => handlers.onManageExclusions?.(folder),
      });
    }
    if (handlers.onRemove) {
      items.push({
        icon: <Icons.CloseCircle className="size-4" />,
        itemTitle: plan.removeItemTitle,
        onItemClick: () =>
          handlers.onRemove?.(folder, plan.removeIsLeave ? "leave" : "remove"),
      });
    }
    if (plan.showDeleteFromServer && handlers.onDeleteFromServer) {
      items.push({
        icon: <Icons.Trash className="size-4" />,
        itemTitle: "Delete from Hippius",
        variant: "destructive",
        onItemClick: () => handlers.onDeleteFromServer?.(folder.folderName, folder.id),
      });
    }
    return items;
  }

  const folder = row.remote;
  if (!folder) return [];
  /** Nothing but opening may reach a drive whose name is not its alone. */
  const unlessSharedName = (act: () => void) => () => {
    if (!refuseSharedName(row)) act();
  };
  const items: ActionItem[] = [];
  if (handlers.onOpen) {
    items.push({
      icon: <Icons.FolderOpen className="size-4" />,
      itemTitle: "Open",
      onItemClick: () => handlers.onOpen?.(row),
    });
  }
  if (handlers.onSyncRemote) {
    items.push({
      icon: <CloudDownload className="size-4" />,
      itemTitle: "Sync to this computer",
      onItemClick: unlessSharedName(() => handlers.onSyncRemote?.(folder)),
    });
  }
  if (handlers.onBrowseRemote) {
    items.push({
      icon: <FolderSearch className="size-4" />,
      itemTitle: "Choose what syncs…",
      onItemClick: unlessSharedName(() => handlers.onBrowseRemote?.(folder)),
    });
  }
  // A drive listed here is one this account owns on the server that is not
  // synced on THIS device -- synced from another machine, or never synced
  // locally. Sharing it needs no local row: the invite is metadata plus a
  // folder mnemonic derived from the master and the label. Withholding the
  // item here meant an owner could not invite anyone to most of their drives
  // from a second machine.
  if (
    SHARED_DRIVES_ENABLED &&
    handlers.onShareRemoteDrive
  ) {
    items.push({
      icon: <UserPlus className="size-4" />,
      itemTitle: "Share drive…",
      onItemClick: unlessSharedName(() => handlers.onShareRemoteDrive?.(folder)),
    });
  }
  if (handlers.onDeleteFromServer) {
    items.push({
      icon: <Icons.Trash className="size-4" />,
      itemTitle: "Delete from Hippius",
      variant: "destructive",
      onItemClick: unlessSharedName(() => handlers.onDeleteFromServer?.(folder.folderName)),
    });
  }
  return items;
}
