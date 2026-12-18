import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { CaptureDevice } from "@/app/lib/tauri/capture";

const tauri = await vi.hoisted(async () => {
  const { makeTauriMock } = await import("@/app/lib/test-utils/tauriMock");
  return makeTauriMock();
});
vi.mock("@tauri-apps/api/core", () => tauri.core);
vi.mock("@tauri-apps/api/event", () => tauri.event);

import { useCaptureDevices } from "../useCaptureDevices";

const BUILT_IN: CaptureDevice = { id: "built-in", name: "MacBook Pro Microphone", isDefault: true };
const PHONE: CaptureDevice = { id: "phone", name: "iPhone Microphone", isDefault: false };

beforeEach(() => tauri.reset());

describe("a menu's device list", () => {
  // Rust's device watch can send a fuller list while a read is still out.
  it("keeps the list Rust sent over an older read that answers after it", async () => {
    let answer: (list: CaptureDevice[]) => void = () => undefined;
    tauri.onInvoke("capture_microphones", () => new Promise((r) => (answer = r)));
    const { result } = renderHook(() => useCaptureDevices("microphone", true));
    expect(result.current.devices).toBeNull();
    expect(result.current.loading).toBe(true);
    await act(() => tauri.emitEvent("capture_microphones", [BUILT_IN, PHONE]));
    await act(async () => answer([BUILT_IN]));
    expect(result.current.devices).toEqual([BUILT_IN, PHONE]);
    expect(result.current.loading).toBe(false);
  });

  it("is empty after a first read that fails, and keeps its list when a later one does", async () => {
    tauri.onInvoke("capture_cameras", () => {
      throw new Error("no helper");
    });
    const { result } = renderHook(() => useCaptureDevices("camera", true));
    await act(async () => undefined);
    expect(result.current.devices).toEqual([]);
    await act(() => tauri.emitEvent("capture_cameras", [PHONE]));
    await act(async () => result.current.refresh());
    expect(result.current.devices).toEqual([PHONE]);
  });

  it("reads nothing where the source is not offered", async () => {
    renderHook(() => useCaptureDevices("microphone", false));
    await act(async () => undefined);
    expect(tauri.core.invoke).not.toHaveBeenCalled();
  });
});
