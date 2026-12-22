import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";

// The "+ New" menu opens only flows the app already has: the shared New
// Folder dialog (through its atom) and, outside a drive folder, the upload
// picker (through its window events), behind the same checks as the Drive
// page's own button. No upload needs a folder synced on this computer.

const room = vi.hoisted(() => ({ allowed: true, calls: [] as unknown[][] }));
vi.mock("@/app/lib/hooks/useCreditCheck", () => ({
  useCreditCheck: () => ({
    requireUploadRoom: async (...args: unknown[]) => {
      room.calls.push(args);
      return room.allowed;
    },
  }),
}));

const toast = vi.hoisted(() => ({ warning: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

// The Sync a folder dialog itself is tested on its own; here only whether the
// menu opens it, and what it does once a folder is added.
vi.mock("@/components/page-sections/settings/AddLocalFolderDialog", () => ({
  AddLocalFolderDialog: ({ open, onSuccess }: { open: boolean; onSuccess: () => void }) =>
    open ? (
      <div role="dialog" aria-label="Sync a folder">
        <button type="button" onClick={onSuccess}>
          Added
        </button>
      </div>
    ) : null,
}));


import NewMenu from "../NewMenu";
import SidebarNewButton from "@/components/sidebar/SidebarNewButton";
import {
  newFolderTargetAtom,
  pageContextActionsAtom,
  type PageContextActions,
} from "@/app/lib/global-atoms/contextMenuAtoms";
import { OPEN_UPLOAD_DIALOG_EVENT, OPEN_UPLOAD_PICKER_EVENT } from "@/app/lib/drive/uploadDialogRequest";
import { triggerSyncPathRefreshAtom } from "@/app/lib/global-atoms/unpinAtoms";

/** What the upload picker was asked for ("files", "folder"), in order. */
const picker: string[] = [];
const onPicker = (e: Event) => picker.push((e as CustomEvent<string>).detail);
window.addEventListener(OPEN_UPLOAD_PICKER_EVENT, onPicker);

function mount(ui: React.ReactNode) {
  const store = createStore();
  render(<Provider store={store}>{ui}</Provider>);
  return store;
}

async function openMenu(name: string) {
  // Radix opens its menu from the keyboard too; jsdom has no real pointer events.
  fireEvent.keyDown(screen.getByRole("button", { name }), { key: "Enter" });
  return screen.findByRole("menu");
}

beforeEach(() => {
  room.allowed = true;
  room.calls = [];
  toast.warning.mockClear();
  picker.length = 0;
});

describe("NewMenu", () => {
  it("offers New folder, Sync a folder, Upload files and Upload folder, in that order", async () => {
    mount(
      <NewMenu>
        <button type="button">New</button>
      </NewMenu>,
    );
    await openMenu("New");
    expect(screen.getAllByRole("menuitem").map((el) => el.textContent)).toEqual([
      "New folder",
      "Sync a folder",
      "Upload files",
      "Upload folder",
    ]);
  });

  it("leaves Sync a folder out where its own button sits beside the menu", async () => {
    mount(
      <NewMenu sync={false}>
        <button type="button">New</button>
      </NewMenu>,
    );
    await openMenu("New");
    expect(screen.queryByRole("menuitem", { name: "Sync a folder" })).toBeNull();
  });

  it("opens Sync a folder after the allowance check and refreshes the drive lists once added", async () => {
    const store = mount(
      <NewMenu>
        <button type="button">New</button>
      </NewMenu>,
    );
    await openMenu("New");
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Sync a folder" }));
    });
    expect(room.calls).toEqual([["folder-sync"]]);
    const before = store.get(triggerSyncPathRefreshAtom);
    fireEvent.click(await screen.findByRole("button", { name: "Added" }));
    expect(store.get(triggerSyncPathRefreshAtom)).toBe(before + 1);
    expect(screen.queryByRole("dialog", { name: "Sync a folder" })).toBeNull();
  });

  it("opens no Sync a folder dialog when the allowance is refused", async () => {
    room.allowed = false;
    mount(
      <NewMenu>
        <button type="button">New</button>
      </NewMenu>,
    );
    await openMenu("New");
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Sync a folder" }));
    });
    expect(screen.queryByRole("dialog", { name: "Sync a folder" })).toBeNull();
  });

  it("opens the shared New Folder dialog for a local drive", async () => {
    const store = mount(
      <NewMenu>
        <button type="button">New</button>
      </NewMenu>,
    );
    await openMenu("New");
    fireEvent.click(screen.getByRole("menuitem", { name: "New folder" }));
    expect(store.get(newFolderTargetAtom)).toEqual({ kind: "local" });
  });

  it("asks the mounted upload host to start an upload of files", async () => {
    const heard = vi.fn();
    window.addEventListener(OPEN_UPLOAD_DIALOG_EVENT, heard);
    mount(
      <NewMenu>
        <button type="button">New</button>
      </NewMenu>,
    );
    await openMenu("New");
    fireEvent.click(screen.getByRole("menuitem", { name: "Upload files" }));
    expect(heard).toHaveBeenCalledTimes(1);
    window.removeEventListener(OPEN_UPLOAD_DIALOG_EVENT, heard);
  });

  it("opens the upload picker for a folder after the upload allowance check", async () => {
    mount(
      <NewMenu>
        <button type="button">New</button>
      </NewMenu>,
    );
    await openMenu("New");
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Upload folder" }));
    });
    expect(room.calls).toEqual([["folder-upload"]]);
    expect(picker).toEqual(["folder"]);
  });

  it("leaves a refused allowance to the plan dialog and opens nothing", async () => {
    room.allowed = false;
    mount(
      <NewMenu>
        <button type="button">New</button>
      </NewMenu>,
    );
    await openMenu("New");
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Upload folder" }));
    });
    expect(picker).toEqual([]);
    expect(toast.warning).not.toHaveBeenCalled();
  });
});

describe("NewMenu with a folder open", () => {
  const target = { kind: "local" as const, label: "work", parentPath: "Photos", driveName: "Work" };

  /** The menu over a page that registered `actions`, with one item chosen. */
  async function choose(item: string, actions: PageContextActions) {
    const store = mount(
      <NewMenu>
        <button type="button">New</button>
      </NewMenu>,
    );
    act(() => store.set(pageContextActionsAtom, actions));
    await openMenu("New");
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: item }));
    });
    return store;
  }

  it("makes the new folder there, without asking for a drive", async () => {
    const store = await choose("New folder", { newFolderTarget: target });
    expect(store.get(newFolderTargetAtom)).toEqual(target);
  });

  it("uploads files and a folder there, through the page's own actions", async () => {
    const onUploadFile = vi.fn();
    const onUploadFolder = vi.fn();
    const asked = vi.fn();
    window.addEventListener(OPEN_UPLOAD_DIALOG_EVENT, asked);
    await choose("Upload files", { newFolderTarget: target, onUploadFile, onUploadFolder });
    expect(onUploadFile).toHaveBeenCalledTimes(1);
    expect(asked).not.toHaveBeenCalled();

    await openMenu("New");
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Upload folder" }));
    });
    expect(onUploadFolder).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog", { name: "Upload Folder" })).not.toBeInTheDocument();
    window.removeEventListener(OPEN_UPLOAD_DIALOG_EVENT, asked);
  });

  it("asks for a drive instead when this account may not add to the open one", async () => {
    const onUploadFile = vi.fn();
    const asked = vi.fn();
    window.addEventListener(OPEN_UPLOAD_DIALOG_EVENT, asked);
    const store = await choose("Upload files", {
      newFolderTarget: target,
      onUploadFile,
      readOnly: true,
    });
    expect(onUploadFile).not.toHaveBeenCalled();
    expect(asked).toHaveBeenCalledTimes(1);
    await openMenu("New");
    fireEvent.click(screen.getByRole("menuitem", { name: "New folder" }));
    expect(store.get(newFolderTargetAtom)).toEqual({ kind: "local" });
    window.removeEventListener(OPEN_UPLOAD_DIALOG_EVENT, asked);
  });

  it("says why when there is no room, rather than doing nothing", async () => {
    room.allowed = false;
    const onUploadFile = vi.fn();
    await choose("Upload files", { newFolderTarget: target, onUploadFile, uploadsBlocked: true });
    expect(room.calls).toEqual([["file-upload", true, "work"]]);
    expect(onUploadFile).not.toHaveBeenCalled();
  });

  // Overview and the list of drives register actions but have no folder open.
  it("asks for a drive over a list of drives", async () => {
    const onUploadFile = vi.fn();
    const asked = vi.fn();
    window.addEventListener(OPEN_UPLOAD_DIALOG_EVENT, asked);
    await choose("Upload files", { onUploadFile });
    expect(onUploadFile).not.toHaveBeenCalled();
    expect(asked).toHaveBeenCalledTimes(1);
    window.removeEventListener(OPEN_UPLOAD_DIALOG_EVENT, asked);
  });
});

describe("SidebarNewButton", () => {
  it("shows New with its chevron when expanded and opens the menu", async () => {
    mount(<SidebarNewButton collapsed={false} />);
    const trigger = screen.getByRole("button", { name: "New" });
    expect(trigger).toHaveTextContent("New");
    expect(trigger).toHaveAttribute("aria-haspopup", "menu");
    await openMenu("New");
    expect(screen.getByRole("menuitem", { name: "Upload files" })).toBeInTheDocument();
  });

  it("is the plus over the word New on the collapsed rail", async () => {
    mount(<SidebarNewButton collapsed />);
    const trigger = screen.getByRole("button", { name: "New" });
    expect(trigger).toHaveTextContent(/^New$/);
    expect(trigger.querySelector("svg")).not.toBeNull();
    expect(trigger).toHaveAttribute("aria-haspopup", "menu");
    await openMenu("New");
    expect(screen.getByRole("menuitem", { name: "New folder" })).toBeInTheDocument();
  });
});

describe("SidebarNewButton focus ring", () => {
  // WebKit draws the ring on focus a script moves, so handing focus back after
  // a click left a ring on New for someone who only used the mouse.
  it("takes the focus back after Escape, not after a click", async () => {
    mount(<SidebarNewButton collapsed={false} />);
    const trigger = screen.getByRole("button", { name: "New" });

    fireEvent.keyDown(await openMenu("New"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());

    await openMenu("New");
    const item = screen.getByRole("menuitem", { name: "Upload files" });
    fireEvent.pointerDown(item);
    fireEvent.click(item);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(trigger).not.toHaveFocus();
  });

  // The sidebar clips at the button's top edge: a ring outside it is cut.
  it.each([false, true])("draws the ring inside the button (collapsed: %s)", (collapsed) => {
    mount(<SidebarNewButton collapsed={collapsed} />);
    const classes = screen.getByRole("button", { name: "New" }).className.split(" ");
    expect(classes).toEqual(expect.arrayContaining(["focus-visible:ring-2", "focus-visible:ring-inset"]));
    expect(classes.filter((name) => name.includes("ring-offset"))).toEqual([]);
    expect(classes.filter((name) => name.includes("ring-drive"))).toEqual(["focus-visible:ring-drive-on-accent"]);
  });
});

describe("SidebarNewButton shortcut", () => {
  const press = (init: KeyboardEventInit, target: EventTarget = window) =>
    act(() => {
      target.dispatchEvent(new KeyboardEvent("keydown", { key: "n", bubbles: true, cancelable: true, ...init }));
    });

  it("opens the menu on Ctrl N", async () => {
    mount(<SidebarNewButton collapsed={false} />);
    press({ ctrlKey: true });
    expect(await screen.findByRole("menuitem", { name: "New folder" })).toBeInTheDocument();
  });

  it("leaves N alone while typing in a field", () => {
    mount(
      <>
        <input aria-label="name" />
        <SidebarNewButton collapsed={false} />
      </>,
    );
    press({ metaKey: true }, screen.getByLabelText("name"));
    expect(screen.queryByRole("menuitem", { name: "New folder" })).toBeNull();
  });

  it("leaves N alone while a dialog is open", () => {
    mount(
      <>
        <div role="dialog" data-state="open" />
        <SidebarNewButton collapsed={false} />
      </>,
    );
    press({ ctrlKey: true });
    expect(screen.queryByRole("menuitem", { name: "New folder" })).toBeNull();
  });
});
