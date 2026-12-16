import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore, type PrimitiveAtom } from "jotai";

// The "+ New" menu opens only flows the app already has: the shared New
// Folder dialog (through its atom), the mounted Upload File host (through
// its window event) and the folder upload dialog, behind the same checks as
// the Drive page's own button.

vi.mock("@/app/lib/global-atoms/unpinAtoms", async () => {
  const { atom } = await import("jotai");
  return { hasConfiguredDrivesAtom: atom(true) };
});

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

// The dialog itself is the Drive's own and is tested there; here it only
// has to be that dialog, opened or not.
vi.mock("@/components/page-sections/drive/FolderUploadDialog", () => ({
  default: ({ open, onClose }: { open: boolean; onClose: () => void }) =>
    open ? (
      <div role="dialog" aria-label="Upload Folder">
        <button type="button" onClick={onClose}>
          Cancel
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
import { hasConfiguredDrivesAtom } from "@/app/lib/global-atoms/unpinAtoms";
import { OPEN_UPLOAD_DIALOG_EVENT } from "@/app/lib/drive/uploadDialogRequest";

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
});

describe("NewMenu", () => {
  it("offers New folder, Upload files and Upload folder, in that order", async () => {
    mount(
      <NewMenu>
        <button type="button">New</button>
      </NewMenu>,
    );
    await openMenu("New");
    expect(screen.getAllByRole("menuitem").map((el) => el.textContent)).toEqual([
      "New folder",
      "Upload files",
      "Upload folder",
    ]);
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

  it("asks the mounted upload host to open the Upload File dialog", async () => {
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

  it("opens the folder upload dialog after the upload allowance check", async () => {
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
    expect(await screen.findByRole("dialog", { name: "Upload Folder" })).toBeInTheDocument();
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
    expect(screen.queryByRole("dialog", { name: "Upload Folder" })).not.toBeInTheDocument();
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it("says why when there is no drive to upload a folder into", async () => {
    const store = mount(
      <NewMenu>
        <button type="button">New</button>
      </NewMenu>,
    );
    act(() => store.set(hasConfiguredDrivesAtom as PrimitiveAtom<boolean>, false));
    await openMenu("New");
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Upload folder" }));
    });
    expect(toast.warning).toHaveBeenCalledWith(expect.stringMatching(/sync folder/i));
    expect(screen.queryByRole("dialog", { name: "Upload Folder" })).not.toBeInTheDocument();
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

  it("is the plus alone on the collapsed rail, still named New", async () => {
    mount(<SidebarNewButton collapsed />);
    const trigger = screen.getByRole("button", { name: "New" });
    expect(trigger).toHaveTextContent("");
    expect(trigger).toHaveAttribute("aria-label", "New");
    await openMenu("New");
    expect(screen.getByRole("menuitem", { name: "New folder" })).toBeInTheDocument();
  });
});
