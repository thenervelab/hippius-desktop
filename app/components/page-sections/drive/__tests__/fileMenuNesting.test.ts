import { describe, expect, it, vi } from "vitest";

import { menuGroups, visibleMenuItems, type ActionItem } from "@/app/components/ui/alt-table/TableActionMenu";
import { nestFileMenu } from "../fileMenuNesting";

const item = (itemTitle: string, over: Partial<ActionItem> = {}): ActionItem => ({
  icon: null,
  itemTitle,
  onItemClick: vi.fn(),
  ...over,
});

/** "Share > (Copy link, Share via link)", with "---" where a line is drawn. */
const outline = (items: ActionItem[]) =>
  items.flatMap((i) => [
    ...(i.separatorBefore ? ["---"] : []),
    i.children ? `${i.itemTitle} > (${i.children.map((c) => c.itemTitle).join(", ")})` : i.itemTitle,
  ]);

const leaves = (items: ActionItem[]): ActionItem[] => items.flatMap((i) => i.children ?? [i]);

// The order a row builds them in, with everything a file can offer.
const FULL = menuGroups(
  [item("View"), item("Edit image")],
  [item("Copy link"), item("Share via link"), item("View insights")],
  [item("Star"), item("Rename"), item("Move to…")],
  [item("Download"), item("Save to Desktop"), item("Reveal in Finder")],
  [item("Dismiss"), item("File details")],
  [item("Move to Trash", { variant: "destructive" })],
);

describe("nestFileMenu", () => {
  it("draws a file's menu as the design does", () => {
    expect(outline(nestFileMenu(FULL))).toEqual([
      "View",
      "Edit image",
      "---",
      "Share > (Copy link, Share via link, View insights)",
      "Rename",
      "Star",
      "Move to…",
      "Save > (Download, Save to Desktop, Reveal in Finder)",
      "Dismiss",
      "File details",
      "---",
      "Move to Trash",
    ]);
  });

  it("loses no item and runs the same action", () => {
    const nested = leaves(nestFileMenu(FULL));
    expect(nested.map((i) => i.itemTitle).sort()).toEqual(FULL.map((i) => i.itemTitle).sort());
    for (const original of FULL) {
      const kept = nested.find((i) => i.itemTitle === original.itemTitle);
      expect(kept?.onItemClick).toBe(original.onItemClick);
    }
  });

  it("makes no submenu for a single item", () => {
    expect(outline(nestFileMenu([item("Share via link"), item("Download"), item("File details")]))).toEqual([
      "Share via link",
      "Download",
      "File details",
    ]);
  });

  it("keeps Move to Trash out of the Move bucket and last, also when it is named Delete", () => {
    for (const title of ["Move to Trash", "Delete", "Delete forever"]) {
      const out = nestFileMenu([item(title, { variant: "destructive" }), item("Rename")]);
      expect(outline(out)).toEqual(["Rename", "---", title]);
    }
  });

  // Move to Trash is drawn neutral (Undo brings it back), so its words, not
  // its colour, put it last.
  it("keeps a neutral Move to Trash last too", () => {
    for (const title of ["Move to Trash", "Deleting..."]) {
      const out = nestFileMenu([item(title), item("Move to\u2026"), item("Rename")]);
      expect(outline(out)).toEqual(["Rename", "Move to\u2026", "---", title]);
    }
  });

  it("keeps Open folder by View, where a list offers it", () => {
    const [view, open] = nestFileMenu([item("View"), item("Open folder"), item("Rename")]);
    expect([view.itemTitle, open.itemTitle]).toEqual(["View", "Open folder"]);
    expect(open.separatorBefore).toBeFalsy();
  });

  it("puts the file manager's item under Save on every platform", () => {
    // `revealMenuLabel` on macOS, Linux and Windows.
    for (const label of ["Reveal in Finder", "Show in folder", "Show in Explorer"]) {
      expect(outline(nestFileMenu([item("Download"), item(label)]))).toEqual([`Save > (Download, ${label})`]);
    }
  });

  it("draws no line above the first item when there is nothing to open", () => {
    const out = nestFileMenu(visibleMenuItems(menuGroups([item("View", { isVisible: false })], [item("Rename")])));
    expect(outline(out)).toEqual(["Rename"]);
  });
});
