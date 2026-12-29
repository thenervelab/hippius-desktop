// The right-click menu in the design's order: open, then Share and Save as
// submenus around Rename and Star, then details, and delete alone below a
// line. Items that cannot apply are left out, not shown disabled, and "View
// on Explorer" lives in File details.
import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";

const invoke = vi.hoisted(() => vi.fn());
// No folder of this drive is shared on its own (Manage access stays out).
vi.mock("@/app/lib/hooks/useOwnedFolderSharing", () => ({ useOwnedFolderSharing: () => new Map() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/app/lib/featureFlags", () => ({
  SHARED_DRIVES_ENABLED: true,
  FOLDER_ROLES_ENABLED: true,
  SCREEN_CAPTURE_ENABLED: true,
}));
vi.mock("@/app/lib/wallet-auth-context", () => ({
  useWalletAuth: () => ({ polkadotAddress: "5Me" }),
}));
vi.mock("@/app/utils/hooks/useUrlParams", () => ({
  useUrlParams: () => ({ getParam: () => null }),
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
const listing = vi.hoisted(() => ({ linked: new Set<string>() }));
vi.mock("@/app/lib/hooks/useSharedFiles", () => ({
  useSharedFiles: () => ({
    getSharesFor: (label: string, path: string) =>
      listing.linked.has(`${label}/${path}`) ? [{ shareToken: "t", createdAt: "2026-11-01T10:00:00Z" }] : [],
    getUnplacedSharesNamed: () => [],
    isLoading: false,
    isError: false,
    refetch: () => {},
  }),
}));
vi.mock("@/app/components/page-sections/drive/useExistingLinks", () => ({
  useExistingLinks: () => ({ linkFor: () => null, isLoadingFor: () => false }),
}));
vi.mock("@/app/components/page-sections/drive/useCopyExistingLink", () => ({
  useCopyExistingLink: () => vi.fn(),
}));
vi.mock("@/app/lib/hooks/useSharedDriveRoles", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app/lib/hooks/useSharedDriveRoles")>();
  const empty = new Set<string>();
  return {
    ...actual,
    useMemberDriveLabels: () => empty,
    useWritableMemberDriveLabels: () => empty,
    useManageableMemberDriveLabels: () => empty,
    useFolderShareInviteOffered: () => true,
  };
});

import FileContextMenu from "../index";
import { openSubmenu } from "./openSubmenu";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { serverCapabilitiesAtom } from "@/app/lib/global-atoms/sharesAtoms";
import { captureSupportKnownAtom, captureSupportedAtom } from "@/app/lib/capture/captureFlow";
import { revealMenuLabel } from "@/lib/utils/isMacPlatform";

const base = {
  label: "My Drive",
  isFolder: false,
  isAssigned: true,
  syncStatus: "synced",
  arionHash: "a".repeat(64),
  arionCid: "b".repeat(64),
  minerIds: [],
  createdAt: 0,
  lastChargedAt: 0,
  isErasureCoded: false,
  mainReqHash: "",
};
const image = {
  ...base,
  name: "Shot.png",
  actualFileName: "Shot.png",
  source: "/Users/me/My Drive/Shot.png",
} as FormattedUserFile;
const video = { ...image, name: "Clip.mp4", actualFileName: "Clip.mp4", source: "/Users/me/My Drive/Clip.mp4" } as FormattedUserFile;
const zip = { ...image, name: "Notes.zip", actualFileName: "Notes.zip", source: "/Users/me/My Drive/Notes.zip" } as FormattedUserFile;
const folder = {
  ...base,
  name: "Trips",
  actualFileName: "Trips",
  isFolder: true,
  source: "/Users/me/My Drive/Trips",
  arionCid: "",
} as FormattedUserFile;
// On the server only: no copy on this computer.
const cloudImage = { ...image, source: undefined, fileId: "srv-1" } as FormattedUserFile;

function open(file: FormattedUserFile) {
  const store = createStore();
  store.set(serverCapabilitiesAtom, { shares: true, share_insights: true, folder_shares: true } as never);
  store.set(captureSupportKnownAtom, true);
  store.set(captureSupportedAtom, true);
  render(
    <Provider store={store}>
      <FileContextMenu
        x={10}
        y={10}
        file={file}
        onClose={() => {}}
        onFileDownload={() => {}}
        onSelectFile={() => {}}
        onShareFile={() => {}}
        onRename={() => {}}
        onDelete={() => {}}
        basePath=""
      />
    </Provider>,
  );
}

/** The menu's items, split where it draws a line. */
function groups(): string[][] {
  const out: string[][] = [[]];
  for (const el of screen.getByRole("menu").querySelectorAll('[role="menuitem"], [role="separator"]')) {
    if (el.getAttribute("role") === "separator") out.push([]);
    else out[out.length - 1].push(el.textContent ?? "");
  }
  return out;
}

/** A submenu's rows; the left arrow closes it again. */
async function submenu(name: "Share" | "Save"): Promise<string[]> {
  const rows = await openSubmenu(name);
  const titles = rows.map((row) => row.textContent ?? "");
  fireEvent.keyDown(rows[0], { key: "ArrowLeft" });
  await waitFor(() => expect(screen.queryByRole("menu", { name })).toBeNull());
  return titles;
}

const REVEAL = () => revealMenuLabel();
const STAR = expect.stringMatching(/^(Star|Unstar)$/);
const DELETE = expect.stringMatching(/Delete|Trash/);

beforeEach(() => {
  vi.clearAllMocks();
  invoke.mockResolvedValue({});
  listing.linked.clear();
});

describe("right-click menu groups", () => {
  it("puts a synced picture's items in the design's order, with Share and Save as submenus", async () => {
    listing.linked.add("My Drive/Shot.png");
    open(image);
    expect(groups()).toEqual([
      ["View", "Edit image"],
      ["Share", "Rename", STAR, "Save", "File details"],
      [DELETE],
    ]);
    expect(await submenu("Share")).toEqual(["Share via link", "View insights"]);
    expect(await submenu("Save")).toEqual(["Download", "Save to Desktop", REVEAL()]);
  });

  it("walks the items and into a submenu with the arrow keys", async () => {
    open(image);
    const menu = screen.getByRole("menu");
    await waitFor(() => expect(menu).toHaveFocus());
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    await waitFor(() => expect(screen.getByRole("menuitem", { name: "View" })).toHaveFocus());
    const save = screen.getByRole("menuitem", { name: "Save" });
    expect(save).toHaveAttribute("aria-expanded", "false");
    save.focus();
    fireEvent.keyDown(save, { key: "ArrowRight" });
    await waitFor(() => expect(screen.getByRole("menuitem", { name: "Download" })).toHaveFocus());
    expect(save).toHaveAttribute("aria-expanded", "true");
  });

  it("never offers View on Explorer: its link is in File details", () => {
    open(image);
    expect(screen.queryByText("View on Explorer")).toBeNull();
  });

  it("leaves View insights out for a file with no link, and makes no submenu for one item", () => {
    open(image);
    expect(groups()[1][0]).toBe("Share via link");
    expect(screen.queryByRole("menuitem", { name: "Share" })).toBeNull();
    expect(screen.queryByText("View insights")).toBeNull();
  });

  it("leaves Edit image out for a picture the editor cannot open and anything else", () => {
    open(video);
    expect(groups()[0]).toEqual(["View"]);
    expect(screen.queryByText("Edit image")).toBeNull();
  });

  it("gives a file that cannot be previewed no first group at all", () => {
    open(zip);
    expect(groups()).toEqual([["Share via link", "Rename", STAR, "Save", "File details"], [DELETE]]);
    expect(screen.queryByText("View")).toBeNull();
  });

  it("leaves Save to Desktop and Reveal out for a file not on this computer", () => {
    open(cloudImage);
    // Download alone is a row of its own, not a submenu of one.
    expect(groups()[1]).toContain("Download");
    expect(screen.queryByRole("menuitem", { name: "Save" })).toBeNull();
    expect(screen.queryByText("Save to Desktop")).toBeNull();
    expect(screen.queryByText(REVEAL())).toBeNull();
  });

  it("offers Retry sync on a file that failed to upload, as the row menu does", async () => {
    open({ ...zip, syncStatus: "failed" } as FormattedUserFile);
    const items = groups().flat();
    expect(items.indexOf("Retry sync")).toBeGreaterThan(-1);
    expect(items.indexOf("Retry sync")).toBeLessThan(items.indexOf("File details"));
    fireEvent.click(screen.getByText("Retry sync"));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("retry_file_failure", { label: "My Drive", path: "Notes.zip" }),
    );
  });

  it("offers no Retry sync on a synced file", () => {
    open(zip);
    expect(screen.queryByText("Retry sync")).toBeNull();
  });

  it("groups a folder with its own items, and no View or Edit image", async () => {
    open(folder);
    expect(groups()).toEqual([["Open"], ["Share", "Rename", STAR, "Save", "Folder details"], [DELETE]]);
    expect(await submenu("Share")).toEqual(["Share via link", "Share folder"]);
    expect(await submenu("Save")).toEqual(["Download", REVEAL()]);
  });

  it("draws lines a screen reader names and Tab never stops on", () => {
    open(image);
    const lines = screen.getAllByRole("separator");
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      expect(line.tagName).toBe("DIV");
      expect(line).not.toHaveAttribute("tabindex");
    }
  });
});
