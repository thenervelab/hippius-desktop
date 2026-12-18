import { describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";

vi.mock("@/app/lib/hooks/use-user-files", () => ({ default: () => ({}) }));
vi.mock("@/app/lib/hooks/api/useDriveStorageStats", () => ({ useDriveStorageStats: () => ({}) }));

import { useDriveHeaderStats, type DriveSources } from "../useDriveSources";
import { STATS_UNAVAILABLE } from "../../driveIndexerStatus";

const sources = (regularFilesData: unknown): DriveSources =>
  ({
    regularFilesData,
    remoteStorageStats: undefined,
    remoteFileCount: undefined,
    driveStatsFailed: false,
  }) as unknown as DriveSources;

describe("useDriveHeaderStats", () => {
  // "0 B" and "0" while the files load would say the drive is empty.
  it("gives no figures for an open drive until its files are read", () => {
    const { result } = renderHook(() => useDriveHeaderStats({ activeSyncFolderLabel: "work", sources: sources(undefined) }));
    expect(result.current.formattedStorageSize).toBe(STATS_UNAVAILABLE);
    expect(result.current.displayedFileCount).toBe(STATS_UNAVAILABLE);
  });

  it("gives the drive's own figures once they are read", () => {
    const data = { files: [], labelStats: { work: { totalBytes: 2000, fileCount: 7 } } };
    const { result } = renderHook(() => useDriveHeaderStats({ activeSyncFolderLabel: "work", sources: sources(data) }));
    expect(result.current.formattedStorageSize).toBe("2 KB");
    expect(result.current.displayedFileCount).toBe(7);
  });

  // A drive that was read and has nothing in it yet is a real zero.
  it("says zero for a drive that was read and is empty", () => {
    const { result } = renderHook(() => useDriveHeaderStats({ activeSyncFolderLabel: "new", sources: sources({ files: [], labelStats: {} }) }));
    expect(result.current.formattedStorageSize).toBe("0 B");
    expect(result.current.displayedFileCount).toBe(0);
  });
});
