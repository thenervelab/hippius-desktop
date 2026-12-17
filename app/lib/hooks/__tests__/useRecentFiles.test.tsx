import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@/lib/wallet-auth-context", () => ({ useWalletAuth: () => ({ polkadotAddress: "5Me" }) }));

import { RECENT_FILES_PAGE_SIZE, recentFilesParams, useRecentFiles, type RecentFilesFilters } from "../useRecentFiles";

describe("recentFilesParams", () => {
  it("asks for the newest first with nothing chosen", () => {
    expect(recentFilesParams({})).toEqual({
      fileExtension: undefined, sizeMin: undefined, sizeMax: undefined,
      dateFrom: undefined, dateTo: undefined, sortBy: "date", sortOrder: "desc",
    });
  });

  it.each<[string, number[], number | undefined, number | undefined]>([
    ["Small", [1], undefined, 999_999],
    ["Medium", [1_000_000], 1_000_000, 100_000_000],
    ["Very Large", [1_000_000_000], 1_000_000_001, undefined],
    ["a custom size", [5_000], 5_000, undefined],
    ["Medium and Large", [1_000_000, 100_000_000], 1_000_000, 1_000_000_000],
    ["Small and Very Large", [1, 1_000_000_000], undefined, undefined],
  ])("turns %s into one range of bytes", (_name, fileSizes, sizeMin, sizeMax) => {
    expect(recentFilesParams({ fileSizes })).toMatchObject({ sizeMin, sizeMax });
  });

  it("takes whole days on this computer's clock, the last one included", () => {
    const { dateFrom, dateTo } = recentFilesParams({ dateRange: { from: "2026-12-01", to: "2026-12-02" } });
    expect(dateFrom).toBe(new Date(2026, 11, 1).getTime() / 1000);
    expect(dateTo).toBe(new Date(2026, 11, 3).getTime() / 1000 - 1);
  });

  it("sorts everything by the column chosen", () => {
    expect(recentFilesParams({}, [{ id: "name", desc: false }])).toMatchObject({ sortBy: "name", sortOrder: "asc" });
    expect(recentFilesParams({}, [{ id: "size", desc: true }])).toMatchObject({ sortBy: "size", sortOrder: "desc" });
    expect(recentFilesParams({}, [{ id: "date_uploaded", desc: false }])).toMatchObject({ sortBy: "date", sortOrder: "asc" });
  });
});

describe("useRecentFiles", () => {
  const file = (id: string, size = 10) => ({ fileId: id, name: id, actualFileName: id, size, isFolder: false, label: "work" });
  const pages = new Map<number, unknown[]>();
  const offsets = () =>
    vi.mocked(invoke).mock.calls
      .filter(([cmd]) => cmd === "search_files")
      .map(([, args]) => (args as { params: { offset: number } }).params.offset);

  beforeEach(() => {
    pages.clear();
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockImplementation(async (cmd, args) => {
      const a = args as { params: { offset: number }; files: { size: number }[] };
      if (cmd === "search_files") return pages.get(a.params.offset) ?? [];
      // What Rust keeps of Small and Very Large.
      if (cmd === "filter_file_entries") return a.files.filter((f) => f.size < 1e6 || f.size > 1e9);
      throw new Error(cmd);
    });
  });

  function mount(filters: RecentFilesFilters = {}) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    return renderHook(() => useRecentFiles(filters, []), { wrapper });
  }

  it("reads the next page where the last one ended, and stops at an empty one", async () => {
    pages.set(0, [file("a"), file("b")]);
    // Another upload pushed "b" into the second page as well.
    pages.set(RECENT_FILES_PAGE_SIZE, [file("b"), file("c")]);
    const { result } = mount();
    await waitFor(() => expect(result.current.files).toHaveLength(2));
    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.files.map((f) => f.name)).toEqual(["a", "b", "c"]));
    expect(result.current.hasMore).toBe(true);
    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.hasMore).toBe(false));
    expect(offsets()).toEqual([0, RECENT_FILES_PAGE_SIZE, 2 * RECENT_FILES_PAGE_SIZE]);
  });

  it("lists a file of the same path in another drive, also of the same name", async () => {
    const photo = (label: string, source: string) => ({ ...file("a"), label, source });
    pages.set(0, [photo("Photos", "/p/a"), photo("Work", "/w/a"), photo("Photos", "")]);
    const { result } = mount();
    await waitFor(() => expect(result.current.files).toHaveLength(3));
  });

  it("reads on past a page with nothing of the sizes chosen", async () => {
    pages.set(0, [file("middling", 5e7)]);
    pages.set(RECENT_FILES_PAGE_SIZE, [file("small", 10), file("huge", 2e9), file("middling2", 5e7)]);
    const { result } = mount({ fileSizes: [1, 1_000_000_000] });
    await waitFor(() => expect(result.current.files.map((f) => f.name)).toEqual(["small", "huge"]));
  });

  it("says so without a connection, instead of loading for ever", async () => {
    vi.mocked(invoke).mockRejectedValue({ kind: "Api", message: "offline" });
    onlineManager.setOnline(false);
    try {
      const { result } = mount();
      await waitFor(() => expect(result.current.error).toBeTruthy());
      expect(result.current.isLoading).toBe(false);
    } finally {
      onlineManager.setOnline(true);
    }
  });

  it("says why it has nothing when the first read fails", async () => {
    vi.mocked(invoke).mockRejectedValue({ kind: "Api", message: "502" });
    const { result } = mount();
    await waitFor(() => expect(result.current.error).toBeTruthy());
    expect(result.current.files).toEqual([]);
  });
});
