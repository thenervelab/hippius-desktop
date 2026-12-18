import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";

const tauri = await vi.hoisted(async () => {
  const { makeTauriMock } = await import("@/app/lib/test-utils/tauriMock");
  return makeTauriMock();
});
const h = vi.hoisted(() => ({
  pick: vi.fn(),
  isDirectory: true,
  eligible: vi.fn(),
  config: vi.fn(),
  listed: vi.fn(),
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
vi.mock("@/app/lib/tauri/syncFolders", () => ({ fetchSyncFoldersWithStats: h.listed }));
vi.mock("../HcfsSetupDialog", () => ({
  HcfsSetupDialog: ({ open }: { open: boolean }) => (open ? <p>Password setup</p> : null),
}));

import { toast } from "sonner";
import { AddLocalFolderDialog } from "../AddLocalFolderDialog";
import { samePath, syncFolderErrorText } from "../useAddLocalFolder";
import { driveStatusesAtom, type DriveEntry } from "@/app/lib/global-atoms/unpinAtoms";

const added = () => tauri.core.invoke.mock.calls.filter(([c]) => c === "add_local_sync_folder").map(([, args]) => args);
const submit = () => screen.getByRole("button", { name: "Sync a folder" });

/** `synced` maps the drives synced here to their folders. */
function renderDialog(synced: Record<string, string> = {}) {
  const onClose = vi.fn();
  const onSuccess = vi.fn();
  const store = createStore();
  store.set(
    driveStatusesAtom,
    new Map<string, DriveEntry>(
      Object.entries(synced).map(([label, path]) => [label, { folderName: label, path, status: { kind: "active" } }]),
    ),
  );
  render(
    <Provider store={store}>
      <AddLocalFolderDialog open onClose={onClose} onSuccess={onSuccess} />
    </Provider>,
  );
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
  h.listed.mockResolvedValue({ local: [], remote: [], remoteFailed: false });
});

const pickAndSubmit = async () => {
  fireEvent.click(screen.getByRole("button", { name: "Choose a folder, or drop one here" }));
  await screen.findByText("/Users/me/Work");
  fireEvent.click(submit());
};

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

  // Said under the folder, in the dialog, so another can be picked at once.
  it("says in the dialog why a folder was refused, and forgets it when another is picked", async () => {
    tauri.onInvoke("add_local_sync_folder", () => {
      throw { kind: "Validation", message: "This folder is already synced as Work." };
    });
    const { onClose, onSuccess } = renderDialog();
    await pickAndSubmit();
    expect(await screen.findByRole("alert")).toHaveTextContent("This folder is already synced as Work.");
    expect(toast.error).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();

    h.pick.mockResolvedValue("/Users/me/Taxes");
    fireEvent.click(screen.getByRole("button", { name: /Users\/me\/Work/ }));
    expect(await screen.findByText("/Users/me/Taxes")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  // A folder synced already is listed whatever happens: it was not just added.
  it("refuses a folder synced already without calling it added", async () => {
    tauri.onInvoke("add_local_sync_folder", () => {
      throw { kind: "Validation", message: "This folder is already synced as Work." };
    });
    h.listed.mockResolvedValue({ local: [{ id: "work", localPath: "/Users/me/Work" }], remote: [], remoteFailed: false });
    const { onClose, onSuccess } = renderDialog({ work: "/Users/me/Work" });
    await pickAndSubmit();
    expect(await screen.findByRole("alert")).toHaveTextContent("This folder is already synced as Work.");
    expect(onSuccess).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(h.listed).not.toHaveBeenCalled();
  });

  it("never shows a transport error, and says what to do instead", async () => {
    tauri.onInvoke("add_local_sync_folder", () => {
      throw { kind: "Http", message: "error sending request for url (https://api.example/x)" };
    });
    renderDialog();
    await pickAndSubmit();
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't reach Hippius. Check your connection and try again.");
    expect(screen.queryByText(/error sending request/)).not.toBeInTheDocument();
  });

  // Rust keeps a folder it listed but could not start: trying again would only
  // hear "already synced", so the dialog closes and the lists show it.
  it("closes and refreshes the lists when the folder was added but could not start", async () => {
    tauri.onInvoke("add_local_sync_folder", () => {
      throw { kind: "Http", message: "timeout" };
    });
    h.listed.mockResolvedValue({ local: [{ id: "work-2", localPath: "/Users/me/Work/" }], remote: [], remoteFailed: false });
    const { onClose, onSuccess } = renderDialog();
    await pickAndSubmit();
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith());
    expect(onClose).toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("Work was added, but syncing couldn't start."));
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

describe("syncFolderErrorText", () => {
  it("keeps Rust's sentence where it wrote one for the person", () => {
    expect(syncFolderErrorText({ kind: "Validation", message: "This folder is inside Hippius." })).toBe("This folder is inside Hippius.");
  });
  it("says what to do for the rest", () => {
    expect(syncFolderErrorText({ kind: "Io", message: "Permission denied (os error 13)" })).toMatch(/couldn't read this folder/);
    expect(syncFolderErrorText({ kind: "Other", message: "Join error" })).toBe("Couldn't sync this folder. Try again.");
    expect(syncFolderErrorText(new Error("boom"))).toBe("Couldn't sync this folder. Try again.");
  });
  it("matches a folder with or without its trailing slash", () => {
    expect(samePath("/Users/me/Work/", "/Users/me/Work")).toBe(true);
    expect(samePath("/Users/me/Work2", "/Users/me/Work")).toBe(false);
  });
});
