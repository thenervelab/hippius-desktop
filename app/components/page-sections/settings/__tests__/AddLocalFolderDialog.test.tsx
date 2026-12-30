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
// The main window's own drop event; a drop on the tray popover never reaches it.
type DragPayload = { type: "enter" } | { type: "over" } | { type: "leave" } | { type: "drop"; paths: string[] };
const drag = vi.hoisted(() => ({ handler: null as null | ((e: { payload: DragPayload }) => void) }));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: (cb: (e: { payload: DragPayload }) => void) => {
      drag.handler = cb;
      return Promise.resolve(() => {
        drag.handler = null;
      });
    },
  }),
}));
const dropOnWindow = (paths: string[]) => drag.handler?.({ payload: { type: "drop", paths } });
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
  HcfsSetupDialog: ({ open, onClose }: { open: boolean; onClose: () => void }) =>
    open ? (
      <div>
        <p>Password setup</p>
        <button type="button" onClick={onClose}>
          Cancel setup
        </button>
      </div>
    ) : null,
}));
const opened = vi.hoisted(() => ({ urls: [] as string[] }));
vi.mock("@/app/lib/drive/openDriveFolder", () => ({
  requestOpenDriveFolder: (url: string) => opened.urls.push(url),
}));

import { toast } from "sonner";
import { AddLocalFolderDialog } from "../AddLocalFolderDialog";
import { SYNC_PICKER_TITLE, samePath, syncAddedToast, syncFolderErrorText } from "../useAddLocalFolder";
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
  const view = (open: boolean) => (
    <Provider store={store}>
      <AddLocalFolderDialog open={open} onClose={onClose} onSuccess={onSuccess} />
    </Provider>
  );
  const { rerender } = render(view(true));
  return { onClose, onSuccess, setOpen: (open: boolean) => rerender(view(open)) };
}

beforeEach(() => {
  tauri.reset();
  vi.clearAllMocks();
  opened.urls = [];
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
    expect(h.pick).toHaveBeenCalledWith(expect.objectContaining({ title: "Choose a folder to sync", directory: true }));
  });

  // Every entry point stays where it is; the toast's Open goes into the new drive.
  it("says the folder was added, with Open going into the new drive", async () => {
    renderDialog();
    await pickAndSubmit();
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    const [message, options] = vi.mocked(toast.success).mock.calls[0] as [
      string,
      { action: { label: string; onClick: () => void } },
    ];
    expect(message).toBe("Work added to sync");
    expect(options.action.label).toBe("Open");
    options.action.onClick();
    expect(opened.urls).toEqual(["/files?openLabel=work-2"]);
  });

  it("takes a dropped folder, refuses a dropped file, and clears the choice", async () => {
    renderDialog();
    await waitFor(() => expect(drag.handler).not.toBeNull());
    h.isDirectory = false;
    await act(async () => dropOnWindow(["/Users/me/a.pdf"]));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("Only folders")));
    expect(submit()).toBeDisabled();

    h.isDirectory = true;
    await act(async () => dropOnWindow(["/Users/me/Photos"]));
    expect(await screen.findByText("/Users/me/Photos")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear selected folder" }));
    expect(submit()).toBeDisabled();
  });

  // A folder dropped on the window with no drive yet opens this dialog with
  // it chosen, so one click makes it the first drive.
  it("opens with a folder handed to it already chosen", async () => {
    const onSuccess = vi.fn();
    render(
      <Provider store={createStore()}>
        <AddLocalFolderDialog open onClose={vi.fn()} onSuccess={onSuccess} initialPath="/Users/me/Trip" />
      </Provider>,
    );
    expect(await screen.findByText("/Users/me/Trip")).toBeInTheDocument();
    fireEvent.click(submit());
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith("work-2"));
    expect(added()).toEqual([{ accountId: "5Me", path: "/Users/me/Trip", folderName: "Trip", mnemonic: null }]);
  });

  // Only drops on the main window: a drop on the tray popover is not this dialog's.
  it("hears drops on the main window only, never every window's", async () => {
    renderDialog();
    await waitFor(() => expect(drag.handler).not.toBeNull());
    const events = tauri.event.listen.mock.calls.map(([name]) => name);
    expect(events).not.toContain("tauri://drag-drop");
    expect(events).not.toContain("tauri://drag-enter");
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

  it("opens empty again after the drive password setup is cancelled", async () => {
    h.config.mockResolvedValue({ has_password: false });
    const { onClose, setOpen } = renderDialog();
    await pickAndSubmit();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    setOpen(false);
    fireEvent.click(await screen.findByRole("button", { name: "Cancel setup" }));
    expect(screen.queryByText("Password setup")).not.toBeInTheDocument();

    setOpen(true);
    expect(await screen.findByRole("button", { name: "Choose a folder, or drop one here" })).toBeInTheDocument();
    expect(screen.queryByText("/Users/me/Work")).not.toBeInTheDocument();
    expect(submit()).toBeDisabled();
  });

  it("keeps no choice from one opening to the next", async () => {
    const { setOpen } = renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "Choose a folder, or drop one here" }));
    await screen.findByText("/Users/me/Work");
    setOpen(false);
    setOpen(true);
    expect(await screen.findByRole("button", { name: "Choose a folder, or drop one here" })).toBeInTheDocument();
    expect(screen.queryByText("/Users/me/Work")).not.toBeInTheDocument();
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

describe("syncAddedToast", () => {
  it("names the folder and opens the new drive by its label", () => {
    expect(syncAddedToast("Taxes 2026", "taxes")).toEqual({
      message: "Taxes 2026 added to sync",
      open: "/files?openLabel=taxes",
    });
  });
  it("has no Open without a label, and a plain message without a name", () => {
    expect(syncAddedToast("", undefined)).toEqual({ message: "Folder added to sync", open: null });
  });
  it("titles the picker in sentence case", () => {
    expect(SYNC_PICKER_TITLE).toBe("Choose a folder to sync");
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
