// The item menu as the design draws it: a short list with Share and Save as
// submenus, in a fixed order, with a line only before Move to Trash.
//
//   View  (then Open, Open folder, Expand folder, Edit image)
//   ----
//   Share >   Copy link, Share via link, View insights, Share folder, Manage access
//   Rename
//   Star
//   Move to…
//   Save >    Download, Save to Desktop, Reveal in Finder
//   (anything else the row offers: Retry sync, Dismiss, ...)
//   File details
//   ----
//   Move to Trash
//
// The row menus build their items in their own order and with their own
// gating. This only regroups what they built, by the visible title (the
// same way `withStarItem` finds Download), so every action stays reachable
// and nothing is gated here. A submenu with one item in it is not made: the
// item stays where the submenu would have been.
//
// Pure and free of app imports, so `TableActionMenu` can use it without
// pulling the drive code into every table that has a menu.

import type { ActionItem } from "@/app/components/ui/alt-table/TableActionMenu";

import { createElement } from "react";
import { Save, Share2 } from "lucide-react";

type Bucket = "view" | "open" | "share" | "rename" | "star" | "move" | "save" | "extra" | "details" | "delete";

const titleOf = (item: ActionItem): string => (typeof item.itemTitle === "string" ? item.itemTitle : "");

const SHARE_TITLES = new Set(["Copy link", "Unlock to copy link", "Share via link", "View insights", "Share folder", "Manage access"]);
const OPEN_TITLES = new Set(["Open", "Open folder", "Expand folder", "Collapse folder", "Edit image"]);
// The delete row by its words too: Move to Trash is drawn neutral, so its
// colour no longer says what it is (and "Move to Trash" is not Move to...).
const DELETE_TITLE = /^(Move to Trash|Delete\b|Deleting)/;

function bucketOf(item: ActionItem): Bucket {
  const title = titleOf(item);
  if (item.variant === "destructive" || DELETE_TITLE.test(title)) return "delete";
  if (title === "View") return "view";
  if (OPEN_TITLES.has(title)) return "open";
  if (SHARE_TITLES.has(title)) return "share";
  if (title === "Rename") return "rename";
  if (title === "Star" || title === "Unstar") return "star";
  if (title.startsWith("Move to")) return "move";
  if (title === "Download" || title === "Save to Desktop" || /^(Reveal|Show) in /.test(title)) return "save";
  if (/^(File|Folder|Drive) details$/.test(title)) return "details";
  return "extra";
}

/** The Share and Save rows: a parent with the items it groups. */
function submenu(title: string, icon: ActionItem["icon"], children: ActionItem[]): ActionItem[] {
  if (children.length === 0) return [];
  if (children.length === 1) return children;
  return [{ icon, itemTitle: title, children }];
}

const ORDER: Bucket[] = ["view", "open"];

/**
 * Regroups a row menu's visible items into the design's order. Items that
 * are not recognised go just before the details row. The order inside a
 * bucket is the order the builder gave.
 */
export function nestFileMenu(items: ActionItem[]): ActionItem[] {
  const buckets = new Map<Bucket, ActionItem[]>();
  for (const item of items) {
    const bucket = bucketOf(item);
    buckets.set(bucket, [...(buckets.get(bucket) ?? []), { ...item, separatorBefore: false }]);
  }
  const get = (bucket: Bucket) => buckets.get(bucket) ?? [];

  const top = ORDER.flatMap(get);
  const middle = [
    ...submenu("Share", createElement(Share2, { className: "size-4" }), get("share")),
    ...get("rename"),
    ...get("star"),
    ...get("move"),
    ...submenu("Save", createElement(Save, { className: "size-4" }), get("save")),
    ...get("extra"),
    ...get("details"),
  ];
  const bottom = get("delete");

  const out: ActionItem[] = [];
  for (const group of [top, middle, bottom]) {
    group.forEach((item, i) => out.push(i === 0 && out.length > 0 ? { ...item, separatorBefore: true } : item));
  }
  return out;
}
