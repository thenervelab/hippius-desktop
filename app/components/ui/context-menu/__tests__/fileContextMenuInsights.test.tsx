// Right-click "View insights": a file with a link (never a folder), right
// after Share via link, once the server has Insights. It opens the Insights
// panel on the file's newest link. A file with no link has no insights, so
// the item is left out rather than opening an empty panel.
import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";

// No folder of this drive is shared on its own (Manage access stays out).
vi.mock("@/app/lib/hooks/useOwnedFolderSharing", () => ({ useOwnedFolderSharing: () => new Map() }));
vi.mock("@/app/lib/wallet-auth-context", () => ({
  useWalletAuth: () => ({ polkadotAddress: "5Me" }),
}));
vi.mock("@/app/utils/hooks/useUrlParams", () => ({
  useUrlParams: () => ({ getParam: () => null }),
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("@/app/lib/hooks/useSharedDriveRoles", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app/lib/hooks/useSharedDriveRoles")>();
  const empty = new Set<string>();
  return {
    ...actual,
    useMemberDriveLabels: () => empty,
    useWritableMemberDriveLabels: () => empty,
    useManageableMemberDriveLabels: () => empty,
  };
});
vi.mock("@/app/components/page-sections/drive/useExistingLinks", () => ({
  useExistingLinks: () => ({ linkFor: () => null, isLoadingFor: () => false }),
}));
vi.mock("@/app/components/page-sections/drive/useCopyExistingLink", () => ({
  useCopyExistingLink: () => vi.fn(),
}));
const listing = vi.hoisted(() => ({
  rows: new Map<string, { shareToken: string; createdAt: string }[]>(),
}));
vi.mock("@/app/lib/hooks/useSharedFiles", () => ({
  useSharedFiles: () => ({
    getSharesFor: (label: string, path: string) => listing.rows.get(`${label}/${path}`) ?? [],
    getUnplacedSharesNamed: () => [],
    isLoading: false,
    isError: false,
    refetch: () => {},
  }),
}));

import FileContextMenu from "../index";
import { openSubmenu } from "./openSubmenu";
import { insightsSheetAtom, serverCapabilitiesAtom } from "@/app/lib/global-atoms/sharesAtoms";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";

const PDF = {
  name: "report.pdf",
  actualFileName: "Work/report.pdf",
  label: "My Drive",
  isFolder: false,
  syncStatus: "synced",
  isAssigned: true,
  source: "/x/Work/report.pdf",
  size: 1200,
} as FormattedUserFile;

function open(file: FormattedUserFile, caps: Record<string, boolean> = { shares: true, share_insights: true }) {
  const store = createStore();
  store.set(serverCapabilitiesAtom, caps as never);
  const onClose = vi.fn();
  render(
    <Provider store={store}>
      <FileContextMenu
        x={10}
        y={10}
        file={file}
        onClose={onClose}
        onFileDownload={() => {}}
        onShareFile={() => {}}
        basePath="Work"
      />
    </Provider>,
  );
  return { store, onClose };
}

beforeEach(() => {
  listing.rows.clear();
});

const LINKS = [
  { shareToken: "old", createdAt: "2026-10-01T10:00:00Z" },
  { shareToken: "new", createdAt: "2026-11-01T10:00:00Z" },
];

describe("right-click View insights", () => {
  it("is offered for a file with a link, right after Share via link", async () => {
    listing.rows.set("My Drive/Work/report.pdf", LINKS);
    open(PDF);
    const labels = (await openSubmenu("Share")).map((row) => row.textContent);
    const share = labels.indexOf("Share via link");
    expect(share).toBeGreaterThanOrEqual(0);
    expect(labels[share + 1]).toBe("View insights");
  });

  it("is left out for a file with no link", () => {
    open(PDF);
    expect(screen.getByText("Share via link")).toBeInTheDocument();
    expect(screen.queryByText("View insights")).toBeNull();
  });

  it("opens the file's newest link, and closes the menu", async () => {
    listing.rows.set("My Drive/Work/report.pdf", LINKS);
    const { store, onClose } = open(PDF);
    await openSubmenu("Share");
    fireEvent.click(screen.getByText("View insights"));
    expect(store.get(insightsSheetAtom)).toMatchObject({
      shareToken: "new",
      fileName: "Work/report.pdf",
      capture: { label: "My Drive", relativePath: "Work/report.pdf", size: 1200 },
    });
    expect(onClose).toHaveBeenCalled();
  });

  it("is offered for a file with a link that has not finished uploading, where Share via link is not", () => {
    listing.rows.set("My Drive/Work/report.pdf", LINKS);
    open({ ...PDF, syncStatus: "uploading" } as FormattedUserFile);
    expect(screen.queryByText("Share via link")).toBeNull();
    expect(screen.getByText("View insights")).toBeInTheDocument();
  });

  it("is not offered for a folder", () => {
    open({ ...PDF, isFolder: true, name: "Work", actualFileName: "Work" } as FormattedUserFile);
    expect(screen.queryByText("View insights")).toBeNull();
  });

  it("is not offered on a server without Insights", () => {
    listing.rows.set("My Drive/Work/report.pdf", LINKS);
    open(PDF, { shares: true });
    expect(screen.queryByText("View insights")).toBeNull();
  });
});
