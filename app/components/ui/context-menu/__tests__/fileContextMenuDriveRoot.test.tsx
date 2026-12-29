// Right-click on a whole drive's row (Starred): Open and Star, nothing else.
// Its source is the drive's sync root, so Delete, Rename, Reveal, Download
// and the rest would act on the whole drive folder. Open goes where the page
// says (`DriveRoute.folderHref`), not to a link built from the page's URL.
import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";

const invoke = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
// No folder of this drive is shared on its own (Manage access stays out).
vi.mock("@/app/lib/hooks/useOwnedFolderSharing", () => ({ useOwnedFolderSharing: () => new Map() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/app/lib/featureFlags", () => ({
  SHARED_DRIVES_ENABLED: true,
  FOLDER_ROLES_ENABLED: true,
  SCREEN_CAPTURE_ENABLED: false,
}));
vi.mock("@/app/lib/wallet-auth-context", () => ({
  useWalletAuth: () => ({ polkadotAddress: "5Me" }),
}));
vi.mock("@/app/utils/hooks/useUrlParams", () => ({
  useUrlParams: () => ({ getParam: () => null }),
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
// "View insights" reads the share listing; these tests are about other items.
vi.mock("@/app/lib/hooks/useSharedFiles", () => ({
  useSharedFiles: () => ({
    getSharesFor: () => [],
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
  };
});

import FileContextMenu from "../index";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { DriveRouteContext } from "@/app/components/page-sections/drive/driveRoute";

const drive = {
  name: "Photos",
  actualFileName: "",
  isFolder: true,
  isDriveRoot: true,
  isAssigned: true,
  label: "Photos",
  source: "/Users/me/Photos",
  arionHash: "",
  arionCid: "",
  minerIds: [],
  createdAt: 0,
  lastChargedAt: 0,
  isErasureCoded: false,
  mainReqHash: "",
} as FormattedUserFile;

beforeEach(() => {
  vi.clearAllMocks();
  invoke.mockResolvedValue({});
});

describe("right-click on a whole drive's row", () => {
  it("offers Open, where the page says, and Star, and nothing that acts on the drive folder", async () => {
    render(
      <Provider store={createStore()}>
        <DriveRouteContext.Provider
          value={{ basePath: "/starred", pinned: null, folderHref: () => "/files?openLabel=Photos" }}
        >
          <FileContextMenu x={10} y={10} file={drive} onClose={() => {}} onFileDownload={() => {}} basePath={null} />
        </DriveRouteContext.Provider>
      </Provider>,
    );
    const open = await screen.findByText("Open");
    expect(open.closest("a")?.getAttribute("href")).toBe("/files?openLabel=Photos");
    expect(screen.getByText(/^(Star|Unstar)$/)).toBeInTheDocument();
    for (const absent of [/Download/, /details/, /Rename/, /Delete/, /Trash/, /Reveal/, /Share/, /Move/]) {
      expect(screen.queryByText(absent)).toBeNull();
    }
  });
});
