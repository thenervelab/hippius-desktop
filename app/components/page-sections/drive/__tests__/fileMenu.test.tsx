// The three-dots menus (files table rows, cards) as short groups with a line
// between them, in the order every file menu uses (`fileMenuItems.tsx`).
// The right-click menu is rendered in `fileContextMenuGroups.test`; the row
// and card menus need the whole Drive provider stack to render, so their
// order is pinned on the source, and the dividers on the shared menu itself.
import React from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

const openFileInEditor = vi.hoisted(() => vi.fn());
vi.mock("@/app/lib/tauri/captureEditor", () => ({
  openFileInEditor: (...args: unknown[]) => openFileInEditor(...args),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import TableActionMenu, {
  menuGroups,
  visibleMenuItems,
  type ActionItem,
} from "@/app/components/ui/alt-table/TableActionMenu";
import { editImageItems, EDIT_IMAGE_LABEL } from "../fileMenuItems";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";

const item = (title: string, extra: Partial<ActionItem> = {}): ActionItem => ({
  icon: null,
  itemTitle: title,
  onItemClick: () => {},
  ...extra,
});
const titles = (items: ActionItem[]) => items.map((i) => [i.itemTitle, Boolean(i.separatorBefore)]);

describe("menuGroups", () => {
  it("draws a line where each group after the first starts, and none for an empty group", () => {
    const items = menuGroups([item("View")], [], [item("Star"), item("Rename")], [item("Download")]);
    expect(titles(items)).toEqual([
      ["View", false],
      ["Star", true],
      ["Rename", false],
      ["Download", true],
    ]);
  });

  it("draws no line above the first item when the first groups are empty", () => {
    expect(titles(menuGroups([], [item("Star")], [item("Delete")]))).toEqual([
      ["Star", false],
      ["Delete", true],
    ]);
  });

  it("moves a group's line onto its first shown item when the first is hidden", () => {
    const items = menuGroups([item("View")], [item("Share", { isVisible: false }), item("Insights")]);
    expect(titles(visibleMenuItems(items))).toEqual([
      ["View", false],
      ["Insights", true],
    ]);
  });
});

describe("TableActionMenu dividers", () => {
  it("draws a separator between groups that the keyboard skips", () => {
    const items = menuGroups([item("View")], [item("Share via link")], [item("Move to Trash", { variant: "destructive" })]);
    render(
      <TableActionMenu dropdownTitle="" items={items} open onOpenChange={() => {}}>
        <button type="button">More</button>
      </TableActionMenu>,
    );
    expect(screen.getAllByRole("menuitem").map((el) => el.textContent)).toEqual([
      "View",
      "Share via link",
      "Move to Trash",
    ]);
    const lines = screen.getAllByRole("separator");
    expect(lines).toHaveLength(2);
    for (const line of lines) expect(line).not.toHaveAttribute("tabindex");
  });
});

describe("editImageItems", () => {
  const shot = {
    name: "Shot.png",
    actualFileName: "Shot.png",
    label: "My Drive",
    isFolder: false,
    source: "/Users/me/My Drive/Trips/Shot.png",
    arionCid: "c".repeat(64),
  } as FormattedUserFile;
  const opts = { enabled: true, memberDrive: false, basePath: "Trips" };

  beforeEach(() => openFileInEditor.mockReset().mockResolvedValue(undefined));

  it("opens a PNG in the editor at the path it is listed under, closing the menu first", () => {
    const onOpen = vi.fn();
    const [edit] = editImageItems(shot, { ...opts, onOpen });
    expect(edit.itemTitle).toBe(EDIT_IMAGE_LABEL);
    edit.onItemClick?.();
    expect(onOpen).toHaveBeenCalled();
    expect(openFileInEditor).toHaveBeenCalledWith("My Drive", "Trips/Shot.png", {
      fileId: undefined,
      arionHash: shot.arionCid,
    });
  });

  it("offers nothing for a file that is not a PNG or JPEG, a member drive, or without the editor", () => {
    expect(editImageItems({ ...shot, name: "Clip.mp4" } as FormattedUserFile, opts)).toEqual([]);
    expect(editImageItems({ ...shot, name: "Trips", isFolder: true } as FormattedUserFile, opts)).toEqual([]);
    expect(editImageItems(shot, { ...opts, memberDrive: true })).toEqual([]);
    expect(editImageItems(shot, { ...opts, enabled: false })).toEqual([]);
  });
});

// The row and card menus' source, split at the group boundaries of their
// `menuGroups(` call.
function menuGroupsOf(relativePath: string, marker: string): string[] {
  const source = readFileSync(join(process.cwd(), relativePath), "utf8").replace(/\s+/g, "");
  const start = source.indexOf(marker);
  expect(start, `${relativePath} builds its menu with menuGroups`).toBeGreaterThan(-1);
  const body = source.slice(start, source.indexOf('variant:"destructive"asconst', start));
  return body.split("],[");
}

const EXPECTED: [string, string[], string[]][] = [
  ["open", ['itemTitle:"View"', "...editImageItems("], ['"Download"', "Details`"]],
  ["share", ["copyLinkItem(", 'itemTitle:"Sharevialink"', "fileInsightsItem("], ['"View"', '"Rename"']],
  ["organize", ['itemTitle:"Rename"', 'itemTitle:"Moveto\\u2026"'], ['"Download"', '"Sharevialink"']],
  ["local", ['itemTitle:"Download"', 'itemTitle:"SavetoDesktop"', "itemTitle:revealMenuLabel()"], ["Details`", '"Rename"']],
  ["info", ["Details`"], ['"Download"', '"Rename"']],
];

describe.each([
  ["files table rows", "app/components/page-sections/drive/files-table/useRowMenu.tsx", "returnmenuGroups([...expandItems,"],
  ["cards", "app/components/page-sections/drive/card-view/index.tsx", "menuGroups([...(file.isFolder&&folderUrl"],
])("the %s menu", (_name, path, marker) => {
  const groups = menuGroupsOf(path, marker);

  it("has six groups, Move to Trash last", () => {
    expect(groups).toHaveLength(6);
    expect(groups[5]).toMatch(/offersDeleteOnRow/);
  });

  it.each(EXPECTED.map((e, i) => [e[0], i, e[1], e[2]] as const))(
    "puts the %s items in group %i and nothing from the others",
    (_group, index, has, hasNot) => {
      for (const needle of has) expect(groups[index]).toContain(needle);
      for (const needle of hasNot) expect(groups[index]).not.toContain(needle);
    },
  );

  it("starts the organize group with Star", () => {
    expect(groups[2]).toMatch(/^\.\.\.\((starItem|cardStar)\?\[(starItem|cardStar)\]:\[\]\)/);
  });

  it("offers no View on Explorer item", () => {
    expect(groups.join("")).not.toContain("ViewonExplorer");
  });
});
