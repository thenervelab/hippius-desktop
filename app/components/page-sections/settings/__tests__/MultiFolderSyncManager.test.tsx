import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "@testing-library/jest-dom";

const listing = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());
const push = vi.hoisted(() => vi.fn());

vi.mock("@/app/lib/tauri/syncFolders", () => ({ fetchSyncFoldersWithStats: listing }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/app/lib/wallet-auth-context", () => ({
  useWalletAuth: () => ({ polkadotAddress: "5Me", getMnemonic: async () => null }),
}));
vi.mock("@/app/lib/hooks/useSharedDriveRoles", () => ({
  useSharedDriveRoles: () => new Map([["Client handover", "viewer"]]),
  refreshSharedWithMe: async () => {},
}));
vi.mock("@/app/lib/hooks/useRefreshWhileSyncing", () => ({ useRefreshWhileSyncing: () => {} }));
vi.mock("@/components/page-sections/drive/StarMark", () => ({ DriveStarMark: () => null }));
vi.mock("../AddLocalFolderDialog", () => ({ AddLocalFolderDialog: () => null }));
vi.mock("sonner", () => ({ toast: { error: toastError, success: vi.fn(), info: vi.fn(), warning: vi.fn() } }));

import MultiFolderSyncManager from "../MultiFolderSyncManager";

const OWN = { id: "work-2", folderName: "Work", localPath: "/Users/alex/Work", isLocal: true, status: "syncing", lastModified: 2 };
const SHARED = { id: "client", folderName: "Client handover", localPath: "/Users/alex/Client", isLocal: true, status: "paused", lastModified: 1, ownerSs58: "5Owner" };
const CLOUD = { folderName: "Photos", deviceName: "iPhone", fileCount: 1, totalBytes: 1, lastModified: 3, origin: { kind: "otherDevice" } };

const show = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MultiFolderSyncManager />
    </QueryClientProvider>,
  );

const menuOf = async (name: string) => {
  fireEvent.contextMenu(await screen.findByRole("button", { name: `Open ${name}` }));
};

beforeEach(() => {
  push.mockReset();
  toastError.mockReset();
  listing.mockReset();
  listing.mockResolvedValue({ local: [OWN, SHARED], remote: [CLOUD], remoteFailed: false });
});

describe("Settings, Synced folders", () => {
  it("lists what is synced here, own and shared, and nothing that is only on the server", async () => {
    show();
    expect(await screen.findByRole("button", { name: "Open Work" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open Client handover" })).toBeInTheDocument();
    expect(screen.queryByText("Photos")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Sync a folder/i })).toBeInTheDocument();
  });

  it("offers the sync controls only", async () => {
    show();
    await menuOf("Work");
    expect(screen.getByText("Pause syncing")).toBeInTheDocument();
    expect(screen.getByText("Sync exclusions")).toBeInTheDocument();
    expect(screen.getByText("Stop syncing on this device")).toBeInTheDocument();
    expect(screen.queryByText("Delete from Hippius")).not.toBeInTheDocument();
    expect(screen.queryByText("Share drive")).not.toBeInTheDocument();
  });

  // A member drive never gets a plain stop, which would strand the membership.
  it("offers leaving, not stopping, on a drive shared with the account", async () => {
    show();
    await menuOf("Client handover");
    expect(screen.getByText("Resume syncing")).toBeInTheDocument();
    expect(screen.getByText("Leave shared drive")).toBeInTheDocument();
    expect(screen.queryByText("Stop syncing on this device")).not.toBeInTheDocument();
  });

  it("opens a folder on My Drive by its sync label", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Open Work" }));
    expect(push).toHaveBeenCalledWith("/files?openLabel=work-2");
  });

  it("still lists them when the server's half could not be read", async () => {
    listing.mockResolvedValue({ local: [OWN], remote: [], remoteFailed: true });
    show();
    expect(await screen.findByRole("button", { name: "Open Work" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  // The list says it could not load, with Try again; no toast says it twice.
  it("says a failed read once, in the list", async () => {
    listing.mockRejectedValue({ kind: "Network", message: "connection refused" });
    show();
    expect(await screen.findByText("Couldn't load your drives right now.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(toastError).not.toHaveBeenCalled();
  });
});
