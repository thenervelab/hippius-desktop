import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const prefs = vi.hoisted(() => ({
  saved: "list" as "list" | "card",
  resolve: null as null | (() => void),
  save: vi.fn(),
}));
vi.mock("@/lib/utils/userPreferencesDb", () => ({
  getViewModePreference: () =>
    new Promise<"list" | "card">((r) => {
      prefs.resolve = () => r(prefs.saved);
    }),
  saveViewModePreference: (mode: string) => prefs.save(mode),
}));

import { useDriveViewMode, VIEW_MODE_CACHE_KEY } from "../useDriveViewMode";

beforeEach(() => {
  window.localStorage.clear();
  prefs.saved = "list";
  prefs.resolve = null;
  prefs.save.mockClear();
});

// The saved choice is in Rust's database, which answers after the first
// paint; cards readers saw the list flash before it.
describe("useDriveViewMode", () => {
  it("draws the last choice before the database answers", () => {
    window.localStorage.setItem(VIEW_MODE_CACHE_KEY, "card");
    const { result } = renderHook(() => useDriveViewMode());
    expect(result.current.viewMode).toBe("card");
  });

  it("lets the database correct the head start, and keeps its answer", async () => {
    window.localStorage.setItem(VIEW_MODE_CACHE_KEY, "card");
    prefs.saved = "list";
    const { result } = renderHook(() => useDriveViewMode());
    await act(async () => prefs.resolve?.());
    expect(result.current.viewMode).toBe("list");
    expect(window.localStorage.getItem(VIEW_MODE_CACHE_KEY)).toBe("list");
  });

  it("saves a change in both places", () => {
    const { result } = renderHook(() => useDriveViewMode());
    act(() => result.current.handleViewModeChange("card"));
    expect(result.current.viewMode).toBe("card");
    expect(prefs.save).toHaveBeenCalledWith("card");
    expect(window.localStorage.getItem(VIEW_MODE_CACHE_KEY)).toBe("card");
  });

  it("ignores a stored value it does not know", () => {
    window.localStorage.setItem(VIEW_MODE_CACHE_KEY, "tiles");
    const { result } = renderHook(() => useDriveViewMode());
    expect(result.current.viewMode).toBe("list");
  });
});
