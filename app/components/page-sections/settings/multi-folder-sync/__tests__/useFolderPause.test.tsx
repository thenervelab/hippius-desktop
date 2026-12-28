import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";

import type { SyncFolder } from "@/app/lib/types/sync-folder";

const h = vi.hoisted(() => ({
  invoke: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
  getMnemonic: vi.fn(async () => "twelve words"),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: h.invoke }));
vi.mock("sonner", () => ({ toast: h.toast }));
vi.mock("@/app/lib/wallet-auth-context", () => ({
  useWalletAuth: () => ({ polkadotAddress: "5Fsam", getMnemonic: h.getMnemonic }),
}));

import { useFolderPause } from "../useFolderPause";

const PHOTOS = { id: "drive-7f3a", folderName: "Photos" } as SyncFolder;

beforeEach(() => {
  vi.clearAllMocks();
  h.invoke.mockResolvedValue(undefined);
});

describe("useFolderPause", () => {
  // Nothing is lost by pausing, so it asks nothing first; the way back is
  // the toast's Resume, one click.
  it("pauses at once and offers Resume in its message", async () => {
    const { result } = renderHook(() => useFolderPause());
    await act(() => result.current.pause(PHOTOS));

    expect(h.invoke).toHaveBeenCalledWith("pause_drive", { label: "drive-7f3a" });
    const [text, options] = h.toast.success.mock.calls[0];
    expect(text).toBe('Sync paused for "Photos"');
    expect(options.action.label).toBe("Resume");

    await act(async () => options.action.onClick());
    expect(h.invoke).toHaveBeenCalledWith("resume_drive", {
      label: "drive-7f3a",
      mnemonic: "twelve words",
    });
    expect(h.toast.success).toHaveBeenLastCalledWith('Sync resumed for "Photos"');
  });

  it("says so when Rust refuses the pause", async () => {
    h.invoke.mockRejectedValueOnce({ kind: "Other", message: "no" });
    const { result } = renderHook(() => useFolderPause());
    await act(() => result.current.pause(PHOTOS));

    expect(h.toast.error).toHaveBeenCalledWith("Failed to pause sync");
    expect(h.toast.success).not.toHaveBeenCalled();
  });
});
