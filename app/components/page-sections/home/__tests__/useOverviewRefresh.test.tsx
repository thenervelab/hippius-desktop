import type { ReactNode } from "react";
import { fireEvent, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/lib/capture/shortcutLabel", () => ({ isMacPlatform: () => true }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { useOverviewRefresh } from "../useOverviewRefresh";

describe("Cmd R on the Overview", () => {
  it("reads the files, the storage and the sources again, and nothing without Cmd", () => {
    const client = new QueryClient();
    const read = vi.spyOn(client, "invalidateQueries");
    renderHook(() => useOverviewRefresh(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    fireEvent.keyDown(window, { key: "r" });
    expect(read).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "r", metaKey: true });
    expect(read.mock.calls.map(([filters]) => filters?.queryKey?.[0])).toEqual([
      "recent-files",
      "drive-storage-stats",
      "storage-overview",
      "file-type-summary",
      "source-summary",
    ]);
  });
});
