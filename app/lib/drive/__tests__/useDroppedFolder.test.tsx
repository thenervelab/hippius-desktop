import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";

// The main window's own drop event: a drop on the tray popover never reaches it.
type DragPayload = { type: "enter" } | { type: "over" } | { type: "leave" } | { type: "drop"; paths: string[] };
const drag = vi.hoisted(() => ({ handler: null as null | ((e: { payload: DragPayload }) => void), unlistened: 0 }));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: (cb: (e: { payload: DragPayload }) => void) => {
      drag.handler = cb;
      return Promise.resolve(() => {
        drag.handler = null;
        drag.unlistened += 1;
      });
    },
  }),
}));
const fs = vi.hoisted(() => ({ folders: new Set<string>(), unreadable: new Set<string>() }));
vi.mock("@tauri-apps/plugin-fs", () => ({
  stat: async (path: string) => {
    if (fs.unreadable.has(path)) throw new Error("gone");
    return { isDirectory: fs.folders.has(path) };
  },
}));
const toast = vi.hoisted(() => ({ error: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { DROP_FIRST_FOLDER, DROP_FOLDER_NOT_FILE, DROP_UNREADABLE_ITEM, useDroppedFolder } from "../useDroppedFolder";

const send = (payload: DragPayload) => act(async () => drag.handler?.({ payload }));

beforeEach(() => {
  drag.handler = null;
  drag.unlistened = 0;
  fs.folders = new Set(["/Users/me/Trip", "/Users/me/Work"]);
  fs.unreadable = new Set();
  vi.clearAllMocks();
});

describe("useDroppedFolder", () => {
  it("takes one dropped folder and says whether a drag is over the window", async () => {
    const onFolder = vi.fn();
    const { result } = renderHook(() => useDroppedFolder(true, onFolder));
    await waitFor(() => expect(drag.handler).not.toBeNull());
    await send({ type: "enter" });
    expect(result.current).toBe(true);
    await send({ type: "drop", paths: ["/Users/me/Trip"] });
    await waitFor(() => expect(onFolder).toHaveBeenCalledWith("/Users/me/Trip"));
    expect(result.current).toBe(false);
  });

  it("refuses a file and an unreadable item, each in a toast", async () => {
    const onFolder = vi.fn();
    renderHook(() => useDroppedFolder(true, onFolder));
    await waitFor(() => expect(drag.handler).not.toBeNull());
    await send({ type: "drop", paths: ["/Users/me/a.pdf"] });
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(DROP_FOLDER_NOT_FILE));
    fs.unreadable.add("/Users/me/gone");
    await send({ type: "drop", paths: ["/Users/me/gone"] });
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(DROP_UNREADABLE_ITEM));
    expect(onFolder).not.toHaveBeenCalled();
  });

  it("uses the first of several folders and says so", async () => {
    const onFolder = vi.fn();
    renderHook(() => useDroppedFolder(true, onFolder));
    await waitFor(() => expect(drag.handler).not.toBeNull());
    await send({ type: "drop", paths: ["/Users/me/Trip", "/Users/me/Work"] });
    await waitFor(() => expect(onFolder).toHaveBeenCalledWith("/Users/me/Trip"));
    expect(onFolder).toHaveBeenCalledTimes(1);
    expect(toast.info).toHaveBeenCalledWith(DROP_FIRST_FOLDER);
  });

  it("hears nothing while inactive, and stops hearing once it closes", async () => {
    const onFolder = vi.fn();
    const { rerender } = renderHook(({ on }) => useDroppedFolder(on, onFolder), { initialProps: { on: false } });
    await new Promise((r) => setTimeout(r, 0));
    expect(drag.handler).toBeNull();
    rerender({ on: true });
    await waitFor(() => expect(drag.handler).not.toBeNull());
    rerender({ on: false });
    expect(drag.unlistened).toBe(1);
    expect(drag.handler).toBeNull();
  });
});
