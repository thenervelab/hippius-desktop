// The sidebar's full New menu: the CREATE / UPLOAD / CAPTURE groups, and the
// capture items only where this computer can capture.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { createStore, Provider } from "jotai";

vi.mock("@/app/lib/featureFlags", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/featureFlags")>()),
  SCREEN_CAPTURE_ENABLED: true,
}));
vi.mock("@/app/lib/hooks/useCreditCheck", () => ({ useCreditCheck: () => ({ requireUploadRoom: async () => true }) }));
vi.mock("@/components/page-sections/drive/FolderUploadDialog", () => ({ default: () => null }));
vi.mock("@/components/page-sections/settings/AddLocalFolderDialog", () => ({ AddLocalFolderDialog: () => null }));
const record = vi.hoisted(() => ({ value: { state: "enabled" } as { state: string; reason?: string } }));
vi.mock("@/app/lib/capture/recordAvailability", () => ({ useRecordAvailability: () => record.value }));
const start = vi.hoisted(() => vi.fn());
vi.mock("@/app/lib/capture/useStartCapture", () => ({ useStartCapture: () => start }));
const getCaptureShortcut = vi.hoisted(() => vi.fn());
vi.mock("@/app/lib/tauri/capture", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/tauri/capture")>()),
  getCaptureShortcut,
}));

import NewMenu from "../NewMenu";
import { captureSupportedAtom } from "@/app/lib/capture/captureFlow";

async function open(supported = true) {
  const store = createStore();
  store.set(captureSupportedAtom, supported);
  render(
    <Provider store={store}>
      <NewMenu variant="full">
        <button type="button">New</button>
      </NewMenu>
    </Provider>,
  );
  fireEvent.keyDown(screen.getByRole("button", { name: "New" }), { key: "Enter" });
  return screen.findByRole("menu");
}
const items = () => screen.getAllByRole("menuitem").map((el) => el.textContent);

beforeEach(() => {
  record.value = { state: "enabled" };
  start.mockReset();
  getCaptureShortcut.mockReset().mockResolvedValue({ accelerator: null });
});

describe("the full New menu", () => {
  it("groups what it offers, with the note that files are encrypted here", async () => {
    const menu = await open();
    expect(items()).toEqual(["New folder", "Sync a folder", "Upload files", "Upload folder", "Record screen", "Take screenshot"]);
    for (const group of ["Create", "Upload", "Capture"]) expect(screen.getByText(group)).toBeInTheDocument();
    expect(menu).toHaveTextContent("Encrypted on your device before upload");
  });

  it("has no Capture group where this computer cannot capture", async () => {
    await open(false);
    expect(items()).toEqual(["New folder", "Sync a folder", "Upload files", "Upload folder"]);
    expect(screen.queryByText("Capture")).toBeNull();
  });

  it.each([
    ["Record screen", "recording"],
    ["Take screenshot", "screenshot"],
  ])("opens the capture bar from %s", async (name, kind) => {
    await open();
    fireEvent.click(screen.getByRole("menuitem", { name: new RegExp(name) }));
    expect(start).toHaveBeenCalledWith(kind);
  });

  it("dims Record with Rust's reason, and leaves it out where there is none", async () => {
    record.value = { state: "disabled", reason: "Needs macOS 15 or later." };
    await open();
    const item = screen.getByRole("menuitem", { name: "Record screen" });
    expect(item).toHaveAttribute("title", "Needs macOS 15 or later.");
    fireEvent.click(item);
    expect(start).not.toHaveBeenCalled();
  });

  it("leaves Record out where recording does not exist", async () => {
    record.value = { state: "hidden" };
    await open();
    expect(items()).not.toContain("Record screen");
  });

  it("shows the screenshot keys only when Hippius holds them", async () => {
    getCaptureShortcut.mockResolvedValue({ accelerator: "CommandOrControl+Shift+2" });
    await open();
    const item = screen.getByRole("menuitem", { name: /Take screenshot/ });
    await waitFor(() => expect(item.textContent).toMatch(/2/));
  });
});
