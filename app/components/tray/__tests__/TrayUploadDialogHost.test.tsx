import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render } from "@testing-library/react";
import "@testing-library/jest-dom";

// The main-window half of the popover's Upload tile and of every "Upload
// files" outside a drive folder: the event in, the plan check, then the
// upload picker (drives online and on this computer), with no synced folder
// needed.

type Handler = (event: { payload: unknown }) => void;
const handlers = vi.hoisted(() => new Map<string, Handler>());
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn((name: string, cb: Handler) => {
    handlers.set(name, cb);
    return Promise.resolve(() => handlers.delete(name));
  }),
}));

const room = vi.hoisted(() => ({ allowed: true, calls: [] as unknown[][] }));
vi.mock("@/app/lib/hooks/useCreditCheck", () => ({
  useCreditCheck: () => ({
    requireUploadRoom: async (...args: unknown[]) => {
      room.calls.push(args);
      return room.allowed;
    },
  }),
}));

import TrayUploadDialogHost from "../TrayUploadDialogHost";
import { TRAY_OPEN_UPLOAD_EVENT } from "@/app/lib/tray/trayDrop";
import { OPEN_UPLOAD_PICKER_EVENT, requestUploadDialog } from "@/app/lib/drive/uploadDialogRequest";

const picked: unknown[] = [];
const onPicker = (e: Event) => picked.push((e as CustomEvent).detail);

async function pressUploadTile() {
  const handler = handlers.get(TRAY_OPEN_UPLOAD_EVENT);
  expect(handler).toBeDefined();
  await act(async () => handler?.({ payload: {} }));
}

beforeEach(() => {
  handlers.clear();
  room.allowed = true;
  room.calls = [];
  picked.length = 0;
  window.addEventListener(OPEN_UPLOAD_PICKER_EVENT, onPicker);
});
afterEach(() => window.removeEventListener(OPEN_UPLOAD_PICKER_EVENT, onPicker));

describe("an upload of files from outside a drive folder", () => {
  it("opens the upload picker after the upload allowance check, from the tray's tile", async () => {
    render(<TrayUploadDialogHost />);
    await pressUploadTile();
    expect(room.calls).toEqual([["file-upload"]]);
    expect(picked).toEqual(["files"]);
  });

  it("does the same for the New menus and the empty states", async () => {
    render(<TrayUploadDialogHost />);
    await act(async () => requestUploadDialog());
    expect(picked).toEqual(["files"]);
  });

  it("leaves a refusal to the plan dialog and opens nothing", async () => {
    room.allowed = false;
    render(<TrayUploadDialogHost />);
    await pressUploadTile();
    expect(picked).toEqual([]);
  });
});
