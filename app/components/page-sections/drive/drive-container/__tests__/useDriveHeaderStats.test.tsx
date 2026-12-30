import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/app/lib/hooks/use-user-files", () => ({ default: () => ({}) }));
vi.mock("@/app/lib/hooks/api/useDriveStorageStats", () => ({ useDriveStorageStats: () => ({}) }));
vi.mock("@/app/lib/wallet-auth-context", () => ({ useWalletAuth: () => ({ polkadotAddress: "5Account" }) }));
const fetchDrives = vi.fn();
vi.mock("@/app/lib/tauri/syncFolders", () => ({ fetchSyncFoldersWithStats: (...args: unknown[]) => fetchDrives(...args) }));

import { onlineDriveTotals, useDriveHeaderStats, type DriveSources } from "../useDriveSources";
import { STATS_UNAVAILABLE } from "../../driveIndexerStatus";

const sources = (regularFilesData: unknown): DriveSources =>
  ({
    regularFilesData,
    remoteStorageStats: undefined,
    remoteFileCount: undefined,
    driveStatsFailed: false,
  }) as unknown as DriveSources;

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const studio = { folderName: "Studio Projects", deviceName: "STUDIO-PC", fileCount: 2140, totalBytes: 96_000_000_000, lastModified: 0 };
// The drive last opened on this computer, which the header used to show for any drive.
const local = { files: [], labelStats: { work: { totalBytes: 2000, fileCount: 7 } } };

describe("useDriveHeaderStats", () => {
  // "0 B" and "0" while the files load would say the drive is empty.
  it("gives no figures for an open drive until its files are read", () => {
    const { result } = renderHook(() => useDriveHeaderStats({ activeSyncFolderLabel: "work", sources: sources(undefined) }), { wrapper });
    expect(result.current?.formattedStorageSize).toBe(STATS_UNAVAILABLE);
    expect(result.current?.displayedFileCount).toBe(STATS_UNAVAILABLE);
  });

  it("gives the drive's own figures once they are read", () => {
    const { result } = renderHook(() => useDriveHeaderStats({ activeSyncFolderLabel: "work", sources: sources(local) }), { wrapper });
    expect(result.current?.formattedStorageSize).toBe("2 KB");
    expect(result.current?.displayedFileCount).toBe(7);
  });

  // A drive that was read and has nothing in it yet is a real zero.
  it("says zero for a drive that was read and is empty", () => {
    const { result } = renderHook(() => useDriveHeaderStats({ activeSyncFolderLabel: "new", sources: sources({ files: [], labelStats: {} }) }), { wrapper });
    expect(result.current?.formattedStorageSize).toBe("0 B");
    expect(result.current?.displayedFileCount).toBe(0);
  });

  // Opening another computer's drive keeps the last local drive as the
  // active one: its figures must not stand in for this drive's.
  it("gives an online-only drive its own figures, not the last local drive's", async () => {
    fetchDrives.mockResolvedValue({ local: [], remote: [studio], remoteFailed: false });
    const { result } = renderHook(
      () => useDriveHeaderStats({ activeSyncFolderLabel: "work", onlineDriveLabel: "Studio Projects", sources: sources(local) }),
      { wrapper },
    );
    expect(result.current?.formattedStorageSize).toBe(STATS_UNAVAILABLE);
    await waitFor(() => expect(result.current?.formattedStorageSize).toBe("96 GB"));
    expect(result.current?.displayedFileCount).toBe(2140);
  });

  it("has no drive figures when the drive list cannot say", async () => {
    fetchDrives.mockResolvedValue({ local: [], remote: [studio], remoteFailed: true });
    const { result } = renderHook(
      () => useDriveHeaderStats({ activeSyncFolderLabel: "work", onlineDriveLabel: "Studio Projects", sources: sources(local) }),
      { wrapper },
    );
    await waitFor(() => expect(result.current).toBeNull());
  });

  // A shared drive is browsed by its owner's identity, which no drive list row has.
  it("has no drive figures for a shared drive, without reading the drive list", () => {
    fetchDrives.mockReset();
    const { result } = renderHook(
      () => useDriveHeaderStats({ activeSyncFolderLabel: "work", onlineDriveLabel: "shared:5Grw~feedface", sources: sources(local) }),
      { wrapper },
    );
    expect(result.current).toBeNull();
    expect(fetchDrives).not.toHaveBeenCalled();
  });
});

describe("onlineDriveTotals", () => {
  it("waits for the list, then finds the drive by name", () => {
    expect(onlineDriveTotals(undefined, "Studio Projects")).toBeUndefined();
    expect(onlineDriveTotals([studio], "Studio Projects")).toEqual({ totalBytes: 96_000_000_000, fileCount: 2140 });
  });

  it("cannot say for a missing name or one two drives share", () => {
    expect(onlineDriveTotals([studio], "Renders")).toBeNull();
    expect(onlineDriveTotals([studio, { ...studio, deviceName: "LAPTOP" }], "Studio Projects")).toBeNull();
  });
});
