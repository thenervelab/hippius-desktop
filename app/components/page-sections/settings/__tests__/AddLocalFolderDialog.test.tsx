import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";

const tauri = await vi.hoisted(async () => {
  const { makeTauriMock } = await import("@/app/lib/test-utils/tauriMock");
  return makeTauriMock();
});
const h = vi.hoisted(() => ({
  pick: vi.fn(),
  isDirectory: true,
  eligible: vi.fn(),
  config: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => tauri.core);
vi.mock("@tauri-apps/api/event", () => tauri.event);
vi.mock("@tauri-apps/api/path", () => ({ homeDir: () => Promise.resolve("/Users/me") }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: h.pick }));
vi.mock("@tauri-apps/plugin-fs", () => ({ stat: () => Promise.resolve({ isDirectory: h.isDirectory }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("@/app/lib/wallet-auth-context", () => ({
  useWalletAuth: () => ({ polkadotAddress: "5Me", getMnemonic: () => Promise.resolve(null) }),
}));
vi.mock("@/lib/hooks/useCreditCheck", () => ({ useCreditCheck: () => ({ checkEligibility: h.eligible }) }));
vi.mock("@/app/lib/utils/hcfsConfigUtils", () => ({ getHcfsConfig: h.config, saveHcfsConfig: vi.fn() }));
vi.mock("@/app/lib/utils/syncPathUtils", () => ({ resolveHostedBy: () => Promise.resolve(null) }));
vi.mock("../HcfsSetupDialog", () => ({
  HcfsSetupDialog: ({ open }: { open: boolean }) => (open ? <p>Password setup</p> : null),
}));

import { toast } from "sonner";
import { AddLocalFolderDialog } from "../AddLocalFolderDialog";

const added = () => tauri.core.invoke.mock.calls.filter(([c]) => c === "add_local_sync_folder").map(([, args]) => args);
const submit = () => screen.getByRole("button", { name: "Sync a folder" });

function renderDialog() {
  const onClose = vi.fn();
  const onSuccess = vi.fn();
  render(<AddLocalFolderDialog open onClose={onClose} onSuccess={onSuccess} />);
  return { onClose, onSuccess };
}

beforeEach(() => {
  tauri.reset();
  vi.clearAllMocks();
  tauri.setInvokeFallback(() => null);
  tauri.onInvoke("add_local_sync_folder", () => "work-2");
  h.pick.mockResolvedValue("/Users/me/Work");
  h.isDirectory = true;
  h.eligible.mockResolvedValue(true);
  h.config.mockResolvedValue({ has_password: true });
});

describe("AddLocalFolderDialog", () => {
  it("adds the folder that was picked and says which drive it became", async () => {
    const { onClose, onSuccess } = renderDialog();
    expect(submit()).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Choose a folder, or drop one here" }));
    expect(await screen.findByText("/Users/me/Work")).toBeInTheDocument();
    fireEvent.click(submit());
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith("work-2"));
    expect(added()).toEqual([{ accountId: "5Me", path: "/Users/me/Work", folderName: "Work", mnemonic: null }]);
    expect(onClose).toHaveBeenCalled();
  });

  it("takes a dropped folder, refuses a dropped file, and clears the choice", async () => {
    renderDialog();
    await waitFor(() => expect(tauri.event.listen).toHaveBeenCalledTimes(3));
    h.isDirectory = false;
    await act(() => tauri.emitEvent("tauri://drag-drop", { paths: ["/Users/me/a.pdf"] }));
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("Only folders"));
    expect(submit()).toBeDisabled();

    h.isDirectory = true;
    await act(() => tauri.emitEvent("tauri://drag-drop", { paths: ["/Users/me/Photos"] }));
    expect(await screen.findByText("/Users/me/Photos")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear selected folder" }));
    expect(submit()).toBeDisabled();
  });

  it("asks for a drive password first when there is none, and adds nothing yet", async () => {
    h.config.mockResolvedValue({ has_password: false });
    renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "Choose a folder, or drop one here" }));
    await screen.findByText("/Users/me/Work");
    fireEvent.click(submit());
    expect(await screen.findByText("Password setup")).toBeInTheDocument();
    expect(added()).toEqual([]);
  });

  it("adds nothing when the plan has no room for it", async () => {
    h.eligible.mockResolvedValue(false);
    const { onClose } = renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "Choose a folder, or drop one here" }));
    await screen.findByText("/Users/me/Work");
    fireEvent.click(submit());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(added()).toEqual([]);
  });
});
