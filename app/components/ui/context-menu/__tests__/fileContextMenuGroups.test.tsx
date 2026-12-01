// The right-click menu as short groups with a line between them, in the
// order every file menu uses (`fileMenuItems.tsx`): open, share, organize,
// this computer, details, delete. Items that cannot apply are left out, not
// shown disabled, and "View on Explorer" lives in File Details now.
import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";

const invoke = vi.hoisted(() => vi.fn());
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
  const details = screen.getByText(/ Details$/).closest("button");
  const container = details?.parentElement;
  if (!container) throw new Error("menu not rendered");
  const out: string[][] = [[]];
  for (const el of Array.from(container.children)) {
    if (el.getAttribute("role") === "separator") out.push([]);
    else out[out.length - 1].push(el.textContent ?? "");
  }
  return out;
}

const REVEAL = () => revealMenuLabel();
const STAR = /^(Star|Unstar)$/;

beforeEach(() => {
  vi.clearAllMocks();
  invoke.mockResolvedValue({});
  listing.linked.clear();
});

describe("right-click menu groups", () => {
  it("groups a synced picture with a link: view, share, organize, this computer, details, delete", () => {
    listing.linked.add("My Drive/Shot.png");
    open(image);
    const g = groups();
    expect(g).toHaveLength(6);
    expect(g[0]).toEqual(["View", "Edit image"]);
    expect(g[1]).toEqual(["Share via link", "View insights"]);
    expect(g[2][0]).toMatch(STAR);
    expect(g[2].slice(1)).toEqual(["Rename"]);
    expect(g[3]).toEqual(["Download", "Save to Desktop", REVEAL()]);
    expect(g[4]).toEqual(["File Details"]);
    expect(g[5]).toHaveLength(1);
    expect(g[5][0]).toMatch(/Delete|Trash/);
  });

  it("never offers View on Explorer: its link is in File Details", () => {
    open(image);
    expect(screen.queryByText("View on Explorer")).toBeNull();
  });

  it("leaves View insights out for a file with no link", () => {
    open(image);
    expect(groups()[1]).toEqual(["Share via link"]);
  });

  it("leaves Edit image out for a picture the editor cannot open and anything else", () => {
    open(video);
    expect(groups()[0]).toEqual(["View"]);
    expect(screen.queryByText("Edit image")).toBeNull();
  });

  it("gives a file that cannot be previewed no first group at all", () => {
    open(zip);
    const g = groups();
    expect(g[0]).toEqual(["Share via link"]);
    expect(screen.queryByText("View")).toBeNull();
  });

  it("leaves Save to Desktop and Reveal out for a file not on this computer", () => {
    open(cloudImage);
    const g = groups();
    expect(g.find((group) => group.includes("Download"))).toEqual(["Download"]);
    expect(screen.queryByText("Save to Desktop")).toBeNull();
    expect(screen.queryByText(REVEAL())).toBeNull();
  });

  it("groups a folder with its own items, and no View or Edit image", () => {
    open(folder);
    const g = groups();
    expect(g[0]).toEqual(["Open"]);
    expect(g[1]).toEqual(["Share via link", "Share folder"]);
    expect(g[2][0]).toMatch(STAR);
    expect(g[2].slice(1)).toEqual(["Rename"]);
    expect(g[3]).toEqual(["Download", REVEAL()]);
    expect(g[4]).toEqual(["Folder Details"]);
    expect(g[5][0]).toMatch(/Delete|Trash/);
  });

  it("draws lines a screen reader names and Tab never stops on", () => {
    open(image);
    const lines = screen.getAllByRole("separator");
    expect(lines).toHaveLength(5);
    for (const line of lines) {
      expect(line.tagName).toBe("DIV");
      expect(line).not.toHaveAttribute("tabindex");
    }
  });
});
