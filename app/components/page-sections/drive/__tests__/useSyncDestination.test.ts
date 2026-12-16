import { describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";

import type { RemoteFolder } from "@/app/lib/types/sync-folder";
import { useSyncDestination } from "../useSyncDestination";

const drive = (folderName: string): RemoteFolder => ({
  folderName,
  deviceName: "Work Mac",
  fileCount: 3,
  totalBytes: 10,
  lastModified: 1,
  origin: { kind: "otherDevice" },
});

describe("useSyncDestination", () => {
  it("never carries the files left out of one drive to another", () => {
    const { result } = renderHook(() => useSyncDestination());
    act(() => result.current.ask(drive("Photos"), ["raw/a.dng"]));
    act(() => result.current.choosePath("/Users/me"));
    expect(result.current.destination).toMatchObject({ localPath: "/Users/me", exclude: ["raw/a.dng"] });

    // Cancelled, then another drive is synced whole.
    act(() => result.current.close());
    act(() => result.current.ask(drive("Work")));
    expect(result.current.destination).toEqual({
      open: true,
      folder: drive("Work"),
      localPath: "",
      exclude: [],
    });

    // And without a cancel in between.
    act(() => result.current.ask(drive("Photos"), ["raw/a.dng"]));
    act(() => result.current.ask(drive("Work")));
    expect(result.current.destination.exclude).toEqual([]);
  });

  it("keeps the answers while the drive password is set up", () => {
    const { result } = renderHook(() => useSyncDestination());
    act(() => result.current.ask(drive("Photos"), ["raw/a.dng"]));
    act(() => result.current.choosePath("/Users/me"));
    act(() => result.current.hide());
    expect(result.current.destination).toMatchObject({
      open: false,
      localPath: "/Users/me",
      exclude: ["raw/a.dng"],
    });
  });
});
