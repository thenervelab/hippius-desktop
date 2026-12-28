"use client";

import { createContext, useContext, type ReactNode } from "react";

import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";

/** A drive a page is pinned to: the Captures page and the captures drive. */
export interface PinnedDrive {
  label: string;
  /** Not synced on this computer: browsed from the server. */
  remote: boolean;
  /**
   * A folder inside the drive the page is rooted at, as a path from the
   * drive's root: captures kept in a folder of another drive. The page lists
   * that folder and what is under it, never the rest of the drive.
   */
  folder?: string;
}

/**
 * The page a drive was opened from, when that is not the Drive page's own
 * folder list: the Shared Drives page.
 */
export interface DriveRouteParent {
  /** The breadcrumb's first crumb, e.g. "Shared". */
  label: string;
  /** Where that crumb, and Back from the drive's root, go. */
  href: string;
}

/**
 * Where the Drive container lives. The Drive page is `/files` with the full
 * folder list; another page can host the same container pinned to one drive
 * (the Captures page), where folder links stay on that page, "up" from the
 * drive's root goes nowhere, and the drive's empty root may say something of
 * its own. The Shared Drives page hosts it too, for the drive a row opened
 * (`parent`): the trail starts at "Shared" and leads back there.
 */
export interface DriveRoute {
  basePath: string;
  pinned: PinnedDrive | null;
  /** Shown instead of the generic empty state at the pinned drive's root. */
  emptyState?: ReactNode;
  /**
   * The page above the drive, when it is not the Drive page's folder list.
   * The drive stays in the URL at every level, root included, so a reload
   * lands in the same place with the same trail.
   */
  parent?: DriveRouteParent;
  /**
   * Where opening a folder row goes, for a page whose rows come from many
   * drives (Starred): each row opens in its own drive, which the URL the
   * page is on cannot say. `parentPath` is the drive-relative folder the row
   * sits in, for a row inside an expanded folder. `null` (or no function)
   * keeps the Drive's own link.
   */
  folderHref?: (folder: FormattedUserFile, parentPath?: string) => string | null;
  /**
   * Opens the folder a file row is in, with the file pointed out, for a page
   * that lists files away from their folders (the Overview's Recent files).
   * The file menus then offer "Open folder".
   */
  showInFolder?: (file: FormattedUserFile) => void;
}

/** The page's own link for a folder row, or `null` to build the Drive's. */
export function pageFolderHref(
  route: DriveRoute,
  folder: FormattedUserFile,
  parentPath?: string,
): string | null {
  return route.folderHref?.(folder, parentPath) ?? null;
}

export const DRIVE_PAGE_ROUTE: DriveRoute = { basePath: "/files", pinned: null };

export const DriveRouteContext = createContext<DriveRoute>(DRIVE_PAGE_ROUTE);

export function useDriveRoute(): DriveRoute {
  return useContext(DriveRouteContext);
}
