import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import "@testing-library/jest-dom";

const recent = vi.hoisted(() => ({
  files: [] as { name: string; actualFileName: string; label: string }[],
  isLoading: false,
  error: null as unknown,
  refetch: vi.fn(),
  hasMore: false,
  loadMore: vi.fn(),
  isLoadingMore: false,
}));
const asked = vi.hoisted(() => ({ filters: undefined as unknown, sorting: undefined as unknown }));
vi.mock("@/app/lib/hooks/useRecentFiles", () => ({
  useRecentFiles: (filters: unknown, sorting: unknown) => {
    Object.assign(asked, { filters, sorting });
    return recent;
  },
}));
const room = vi.hoisted(() => ({ full: false }));
vi.mock("@/components/page-sections/drive/drive-container/useDriveUploadRoom", () => ({
  useDriveUploadRoom: () => ({ isStorageFull: room.full, requireUploadRoom: async () => true, indexerBannerError: null }),
}));
vi.mock("@/components/page-sections/drive/drive-container/useDriveViewMode", () => ({
  useDriveViewMode: () => ({ viewMode: "list", handleViewModeChange: vi.fn() }),
}));
vi.mock("@/app/lib/hooks/api/useDriveStorageStats", () => ({
  useDriveStorageStats: () => ({ data: { fileCount: 12456 }, error: null }),
}));
const overview = vi.hoisted(() => ({ data: { usedPending: false, usedDisplay: "2.4 GB" } }));
vi.mock("@/app/lib/hooks/api/useStorageOverview", () => ({ useStorageOverview: () => overview }));
const unclear = vi.hoisted(() => ({ names: new Set<string>() }));
vi.mock("@/app/lib/hooks/useUnclearDrives", () => ({ useUnclearDrives: () => unclear.names }));
const uploads = vi.hoisted(() => vi.fn());
vi.mock("@/app/lib/drive/uploadDialogRequest", () => ({ requestUploadDialog: uploads, requestUploadPicker: vi.fn() }));
vi.mock("@/app/lib/drive/useOsDropTarget", () => ({ useOsDropTarget: vi.fn() }));
// Whether the account has any drive to upload to (its own tests in lib/drive).
const targets = vi.hoisted(() => ({ state: "unknown" as "some" | "none" | "unknown" }));
vi.mock("@/app/lib/drive/uploadTargets", () => ({ useUploadTargetState: () => targets.state }));
vi.mock("@/components/ui/SyncConnectivityAlert", () => ({ SyncConnectivityAlert: () => null }));
vi.mock("@/components/page-sections/settings/AddLocalFolderDialog", () => ({
  AddLocalFolderDialog: ({ open }: { open: boolean }) => (open ? <div role="dialog" aria-label="Sync a folder" /> : null),
}));
const pills = vi.hoisted(() => ({ props: {} as Record<string, (value: unknown) => void> }));
vi.mock("@/components/page-sections/drive/FilterPills", () => ({
  default: (props: Record<string, (value: unknown) => void>) => {
    pills.props = props;
    return null;
  },
}));
const opened = vi.hoisted(() => vi.fn());
vi.mock("@/app/(pages)/useShowQueuedFileInFolder", () => ({ useShowQueuedFileInFolder: () => opened }));
const table = vi.hoisted(() => ({ props: {} as Record<string, unknown>, route: null as DriveRoute | null }));
vi.mock("@/components/page-sections/drive/DriveContent", () => ({
  default: function Table(props: Record<string, unknown>): ReactNode {
    table.props = props;
    table.route = useDriveRoute();
    const rows = props.displayedData as { name: string }[];
    return <div data-testid="table">{rows.map((row) => <p key={row.name}>{row.name}</p>)}</div>;
  },
}));

import { useDriveRoute, type DriveRoute } from "@/components/page-sections/drive/driveRoute";
import { driveStatusesAtom, type DriveEntry } from "@/app/lib/global-atoms/unpinAtoms";
import { pendingRemovalsAtom } from "@/app/lib/drive/pendingRemovals";
import OverviewFiles from "../OverviewFiles";

const WORK: DriveEntry = { folderName: "Work", path: "/Users/me/Work", status: { kind: "active" } } as DriveEntry;
const row = (name: string, label = "work") => ({ name, actualFileName: `Docs/${name}`, label });

function show({ drives = [["work", WORK]] as [string, DriveEntry][] } = {}) {
  const store = createStore();
  store.set(driveStatusesAtom, new Map(drives));
  render(<Provider store={store}><OverviewFiles /></Provider>);
  return store;
}

beforeEach(() => {
  Object.assign(recent, { files: [row("a.pdf"), row("b.png", "Photos")], isLoading: false, error: null, hasMore: false });
  recent.refetch.mockReset();
  uploads.mockReset();
  room.full = false;
  targets.state = "unknown";
});

describe("OverviewFiles", () => {
  it("lists the latest files of every drive under the whole account's totals", () => {
    show();
    expect(screen.getByRole("heading", { name: "Recent files" })).toBeInTheDocument();
    expect(screen.getByText("a.pdf")).toBeInTheDocument();
    expect(screen.getByText("b.png")).toBeInTheDocument();
    expect(screen.getByText("2.4 GB")).toBeInTheDocument();
    expect(screen.getByText("12,456")).toBeInTheDocument();
    expect(table.props).toMatchObject({ drivePathsByLabel: { work: "/Users/me/Work" }, serverSorted: true });
  });

  it("reads the list again with each filter and sort, and keeps the ones before", () => {
    show();
    act(() => pills.props.onFileExtensionChange("pdf"));
    act(() => pills.props.onFileSizesChange([1]));
    expect(asked.filters).toEqual({ fileExtension: "pdf", fileSizes: [1] });
    expect((table.props.activeFilters as unknown[]).length).toBe(2);
    act(() => (table.props.onSortingChange as (s: unknown) => void)([{ id: "name", desc: false }]));
    expect(asked.sorting).toEqual([{ id: "name", desc: false }]);
  });

  it("takes a file out the moment it is deleted", () => {
    const store = show();
    act(() => store.set(pendingRemovalsAtom, [{ label: "work", path: "Docs/a.pdf", until: Date.now() + 60_000 }]));
    expect(screen.queryByText("a.pdf")).toBeNull();
    expect(screen.getByText("b.png")).toBeInTheDocument();
  });

  it("keeps a file whose drive shares its name apart from the other drive", () => {
    unclear.names = new Set(["Photos"]);
    show();
    const [own, other] = table.props.displayedData as { name: string; label: string }[];
    expect(own.label).toBe("work");
    expect(other).toMatchObject({ name: "b.png", label: "unclear:Photos" });
    unclear.names = new Set();
  });

  it("opens the folder a file is in, on its own drive", () => {
    show();
    table.route?.showInFolder?.(recent.files[0] as never);
    expect(opened).toHaveBeenCalledWith({ label: "work", path: "Docs/a.pdf" });
  });

  it("offers the first upload to a new account, not while the plan is full", () => {
    recent.files = [];
    show();
    fireEvent.click(screen.getByRole("button", { name: "Upload files" }));
    expect(uploads).toHaveBeenCalled();
  });

  // The upload picker offers the drives online too, so nothing needs a
  // folder synced on this computer first.
  it("offers the first upload with no folder synced here", () => {
    recent.files = [];
    uploads.mockReset();
    show({ drives: [] });
    expect(screen.queryByRole("button", { name: "Sync a folder" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Upload files" }));
    expect(uploads).toHaveBeenCalled();
  });

  // With no drive anywhere there is nowhere to upload to: the way in is a
  // synced folder, by its button or by dropping one on the window.
  it("leads a new account with no drive with Sync a folder, not Upload", () => {
    recent.files = [];
    targets.state = "none";
    show({ drives: [] });
    expect(screen.queryByRole("button", { name: "Upload files" })).toBeNull();
    expect(screen.getByText("Or drop a folder here")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Sync a folder" }));
    return vi.waitFor(() => expect(screen.getByRole("dialog", { name: "Sync a folder" })).toBeInTheDocument());
  });

  it("offers Upload again once there is a drive to upload to", () => {
    recent.files = [];
    targets.state = "some";
    show({ drives: [] });
    expect(screen.getByRole("button", { name: "Upload files" })).toBeInTheDocument();
    expect(screen.queryByText("Or drop a folder here")).toBeNull();
  });

  it("can upload from the list's own menu with no folder synced here", () => {
    show({ drives: [] });
    expect(table.props).toMatchObject({ isSyncPathEmpty: false });
  });

  it("offers nothing to press while the plan is full", () => {
    recent.files = [];
    room.full = true;
    show();
    expect(screen.getByRole("button", { name: "Upload files" })).toBeDisabled();
  });

  it("never calls an account new because a filter matched nothing or the read failed", () => {
    recent.files = [];
    recent.error = { kind: "Api", message: "502" };
    show();
    expect(screen.queryByRole("button", { name: "Upload files" })).toBeNull();
    expect(table.props).toMatchObject({ loadError: recent.error });
  });

  // No scrolling inside the card: it draws what fits and the rest are a
  // filter, or View all, away.
  it("draws only the rows that fit, with no scroll rail, and offers the rest on My Drive", () => {
    recent.files = Array.from({ length: 30 }, (_, i) => row(`f${i}.pdf`));
    show();
    expect((table.props.displayedData as unknown[]).length).toBe(12);
    expect((table.props.filteredData as unknown[]).length).toBe(30);
    expect(table.props).toMatchObject({ hasMore: false, isLoadingMore: false });
    expect(screen.getByRole("link", { name: "View all" })).toHaveAttribute("href", "/files");
    expect(screen.getByTestId("table").parentElement?.closest(".files-scroll")).toHaveClass("files-fit");
  });

  it("asks for more when the window has room for more than it holds", () => {
    recent.loadMore.mockReset();
    Object.assign(recent, { hasMore: true });
    show();
    expect(recent.loadMore).toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "View all" })).toBeInTheDocument();
  });

  it("offers no View all when everything is on screen", () => {
    show();
    expect(screen.queryByRole("link", { name: "View all" })).toBeNull();
  });
});
