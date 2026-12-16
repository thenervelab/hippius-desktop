import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

const list = vi.hoisted(() => ({
  data: undefined as unknown,
  error: null as unknown,
  isPending: false,
  isError: false,
  refresh: vi.fn(),
}));
vi.mock("@/app/lib/hooks/useDriveList", () => ({ useDriveList: () => list }));
const room = vi.hoisted(() => ({ full: false }));
vi.mock("@/components/page-sections/drive/drive-container/useDriveUploadRoom", () => ({
  useDriveUploadRoom: () => ({ isStorageFull: room.full, requireUploadRoom: async () => true, indexerBannerError: null }),
}));
vi.mock("@/components/page-sections/drive/drive-container/useDriveViewMode", () => ({
  useDriveViewMode: () => ({ viewMode: "list", handleViewModeChange: vi.fn() }),
}));
const sync = vi.hoisted(() => vi.fn());
vi.mock("@/app/lib/hooks/useTriggerSync", () => ({ useTriggerSync: () => sync }));
vi.mock("@/app/lib/hooks/api/useDriveStorageStats", () => ({
  useDriveStorageStats: () => ({ data: { fileCount: 12 }, error: null }),
}));
vi.mock("@/app/lib/hooks/api/useStorageOverview", () => ({
  useStorageOverview: () => ({ data: { usedPending: false, usedBytes: 5, usedDisplay: "2.4 GB" } }),
}));
vi.mock("@/app/lib/drive/useOsDropTarget", () => ({ useOsDropTarget: vi.fn() }));
vi.mock("@/components/ui/SyncConnectivityAlert", () => ({ SyncConnectivityAlert: () => null }));
vi.mock("@/components/page-sections/drive/FolderUploadDialog", () => ({ default: () => null }));
vi.mock("@/components/page-sections/settings/AddLocalFolderDialog", () => ({
  AddLocalFolderDialog: ({ open }: { open: boolean }) => (open ? <div role="dialog" aria-label="Sync a folder" /> : null),
}));
vi.mock("@/components/page-sections/drive/folder-list/FolderListEmptyState", () => ({
  default: ({ onSyncFolder, disabled }: { onSyncFolder: () => void; disabled: boolean }) => (
    <button type="button" onClick={onSyncFolder} disabled={disabled}>Sync a folder</button>
  ),
}));
vi.mock("@/components/page-sections/drive/DriveContent", () => ({
  default: ({ isLoading, displayedData, drivePathsByLabel }: {
    isLoading: boolean;
    displayedData: { name: string }[];
    drivePathsByLabel: Record<string, string>;
  }): ReactNode => (
    <div data-testid="table" data-loading={isLoading} data-paths={JSON.stringify(drivePathsByLabel)}>
      {displayedData.map((row) => <p key={row.name}>{row.name}</p>)}
    </div>
  ),
}));

import OverviewFiles from "../OverviewFiles";

const LOCAL = {
  id: "work",
  folderName: "Work",
  localPath: "/Users/me/Work",
  isLocal: true,
  status: "synced",
  fileCount: 3,
  totalBytes: 1200,
  lastModified: 1_000,
};
const REMOTE = {
  folderName: "Photos",
  deviceName: "MacBook",
  fileCount: 9,
  totalBytes: 5000,
  lastModified: 2_000,
  origin: { kind: "otherDevice" },
};

beforeEach(() => {
  Object.assign(list, { data: { local: [LOCAL], remote: [REMOTE] }, error: null, isPending: false, isError: false });
  list.refresh.mockReset();
  sync.mockReset();
  room.full = false;
});

describe("OverviewFiles", () => {
  it("lists the account's drives, the synced ones with where they are on disk", () => {
    render(<OverviewFiles />);
    expect(screen.getByText("Work")).toBeInTheDocument();
    expect(screen.getByText("Photos")).toBeInTheDocument();
    expect(screen.getByTestId("table")).toHaveAttribute("data-paths", '{"work":"/Users/me/Work"}');
    expect(screen.getByText("12")).toBeInTheDocument();
    // The size used is in the storage card beside the list, not here too.
    expect(screen.queryByText("2.4 GB")).not.toBeInTheDocument();
  });

  it("holds the table's placeholder while the first read runs", () => {
    Object.assign(list, { data: undefined, isPending: true });
    render(<OverviewFiles />);
    expect(screen.getByTestId("table")).toHaveAttribute("data-loading", "true");
  });

  it("offers to sync a folder when there are no drives, not while the plan is full", async () => {
    Object.assign(list, { data: { local: [], remote: [] } });
    const { unmount } = render(<OverviewFiles />);
    fireEvent.click(screen.getByRole("button", { name: "Sync a folder" }));
    expect(await screen.findByRole("dialog", { name: "Sync a folder" })).toBeInTheDocument();
    unmount();
    room.full = true;
    render(<OverviewFiles />);
    expect(screen.getByRole("button", { name: "Sync a folder" })).toBeDisabled();
  });

  it.each([
    ["the read fails", { data: undefined, isError: true, error: { kind: "Api", message: "502" } }],
    ["only the server's half failed and nothing is synced here", { data: { local: [], remote: [], remoteFailed: true } }],
  ])("says it could not load, never that there are no drives, when %s", (_case, state) => {
    Object.assign(list, state);
    render(<OverviewFiles />);
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load your files right now.");
    expect(screen.queryByRole("button", { name: "Sync a folder" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(list.refresh).toHaveBeenCalled();
  });

  it("keeps the drives synced here when only the server's half failed", () => {
    Object.assign(list, { data: { local: [LOCAL], remote: [], remoteFailed: true } });
    render(<OverviewFiles />);
    expect(screen.getByText("Work")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("starts a sync with Refresh, as the Drive page does", () => {
    render(<OverviewFiles />);
    fireEvent.click(screen.getByRole("button", { name: "Refresh files" }));
    expect(sync).toHaveBeenCalled();
    expect(list.refresh).toHaveBeenCalled();
  });
});
