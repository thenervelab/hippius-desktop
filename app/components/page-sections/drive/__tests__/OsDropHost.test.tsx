import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";

// Files dropped on the main window from the OS, on every view that takes
// them: Recent Files, the drive list and Shared Drives ask which drive and
// folder, online or on this computer, with no folder synced here needed;
// inside a drive (local or remote) and inside its folders the drop goes
// there. The Tauri webview drop event is mocked; so are the upload dialogs
// (each has its own tests) and the remote upload calls.

type DragPayload =
  | { type: "enter"; paths: string[]; position: { x: number; y: number } }
  | { type: "over"; position: { x: number; y: number } }
  | { type: "drop"; paths: string[]; position: { x: number; y: number } }
  | { type: "leave" };
const drag = vi.hoisted(() => ({
  handler: null as null | ((e: { payload: DragPayload }) => void),
}));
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

// Which dropped paths are folders (the real one stats them through Rust).
const classified = vi.hoisted(() => ({ folders: new Set<string>(), unreadable: new Set<string>() }));
vi.mock("@/lib/utils/filterDroppedPaths", () => ({
  filterDroppedPaths: async (paths: string[]) => ({
    files: paths.filter((p) => !classified.folders.has(p) && !classified.unreadable.has(p)),
    folders: paths.filter((p) => classified.folders.has(p)),
  }),
}));

// The drives Rust lists for a drop, and the picker (Move to…, in its upload
// form, which has its own tests): a button per drive, choosing `folder.path`.
const drives = vi.hoisted(() => ({
  list: [] as { label: string; name: string; remote: boolean; syncPath: string | null; shared: boolean }[],
}));
const folder = vi.hoisted(() => ({ path: "" }));
const synced = vi.hoisted(() => ({ files: vi.fn(async () => {}), folder: vi.fn(async () => {}) }));
// The system's own file dialog, for an upload from a New menu.
const chosen = vi.hoisted(() => ({ paths: null as string[] | null, kinds: [] as string[] }));
vi.mock("@/app/lib/drive/uploadDestination", async (actual) => ({
  ...(await actual<typeof import("@/app/lib/drive/uploadDestination")>()),
  listUploadDestinations: vi.fn(),
  addFilesToSyncedDrive: synced.files,
  addFolderToSyncedDrive: synced.folder,
  chooseLocalPaths: vi.fn(async (kind: string) => {
    chosen.kinds.push(kind);
    return chosen.paths;
  }),
}));
vi.mock("@/app/components/page-sections/drive/move/MoveDialog", () => ({
  default: (props: {
    upload: { title: string } | null;
    target: { label: string };
    destinations: { label: string }[];
    onMove: (path: string, name: string, drive: unknown) => void;
  }) =>
    props.upload ? (
      <div role="dialog" aria-label={props.upload.title} data-start={props.target.label}>
        {props.destinations.map((d) => (
          <button key={d.label} onClick={() => props.onMove(folder.path, "x", d.label === props.target.label ? null : d)}>
            {`to ${d.label}`}
          </button>
        ))}
      </div>
    ) : null,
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

vi.mock("@/app/lib/wallet-auth-context", () => ({
  useWalletAuth: () => ({ polkadotAddress: "5Account" }),
}));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({}),
  useQuery: (o: { enabled: boolean }) => ({ data: o.enabled ? drives.list : undefined, isError: false, error: null }),
}));
const mutated = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/app/lib/utils/fileMutationEvents", () => ({ notifyFilesMutated: mutated }));

const remote = vi.hoisted(() => ({
  files: vi.fn(async (args: { onUploaded?: () => void }) => args.onUploaded?.()),
  folder: vi.fn(async (args: { onUploaded?: () => void }) => args.onUploaded?.()),
}));
vi.mock("@/app/lib/hooks/useRemoteUploadActions", () => ({
  uploadPathsToRemoteFolder: remote.files,
  uploadFolderPathToRemoteFolder: remote.folder,
}));

const toast = vi.hoisted(() => ({ error: vi.fn(), info: vi.fn(), warning: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

vi.mock("@/app/components/page-sections/drive/UploadFileDialog", () => ({
  default: (props: {
    open: boolean;
    initialPaths: string[] | null;
    defaultFolderLabel: string | null;
    nestedUpload?: { folderName: string; subfolder?: string };
  }) =>
    props.open ? (
      <div
        role="dialog"
        aria-label="Upload File"
        data-paths={props.initialPaths?.join(",")}
        data-drive={props.defaultFolderLabel ?? ""}
        data-folder={props.nestedUpload?.subfolder ?? ""}
      />
    ) : null,
}));
vi.mock("@/app/components/page-sections/drive/FolderUploadDialog", () => ({
  default: (props: { open: boolean; initialFolderPath?: string; defaultFolderLabel?: string | null }) =>
    props.open ? (
      <div
        role="dialog"
        aria-label="Upload Folder"
        data-path={props.initialFolderPath}
        data-drive={props.defaultFolderLabel ?? ""}
      />
    ) : null,
}));

import OsDropHost, { NO_DRIVE_FOR_DROP } from "../OsDropHost";
import { requestUploadPicker } from "@/app/lib/drive/uploadDialogRequest";
import { claimOsDrops, registerOsDropTarget, type OsDropTarget } from "@/app/lib/drive/osDrop";
import { setInAppDragActive } from "@/app/lib/drive-move/inAppDrag";
import { parkTrayDrop } from "@/app/lib/tray/trayDrop";

const cleanups: Array<() => void> = [];
function onView(target: OsDropTarget) {
  cleanups.push(registerOsDropTarget(() => target));
}

async function mount() {
  render(
    <Provider store={createStore()}>
      <OsDropHost />
    </Provider>,
  );
  // The listener is registered after a dynamic import.
  await vi.waitFor(() => expect(drag.handler).not.toBeNull());
}

const at = { x: 10, y: 10 };
async function dragIn(paths: string[]) {
  await act(async () => drag.handler?.({ payload: { type: "enter", paths, position: at } }));
}
async function drop(paths: string[]) {
  await act(async () => {
    drag.handler?.({ payload: { type: "drop", paths, position: at } });
    // Let the classification and the gates settle.
    await new Promise((r) => setTimeout(r, 0));
  });
}

beforeEach(() => {
  drag.handler = null;
  classified.folders = new Set();
  classified.unreadable = new Set();
  room.allowed = true;
  room.calls = [];
  remote.files.mockClear();
  remote.folder.mockClear();
  mutated.mockClear();
  toast.error.mockClear();
  toast.info.mockClear();
  toast.warning.mockClear();
  synced.files.mockClear();
  synced.folder.mockClear();
  folder.path = "";
  chosen.paths = null;
  chosen.kinds = [];
  drives.list = [
    { label: "Photos", name: "Photos", remote: true, syncPath: null, shared: false },
    { label: "default", name: "Hippius", remote: false, syncPath: "/Users/me/Hippius", shared: false },
  ];
});
afterEach(() => {
  cleanups.splice(0).forEach((fn) => fn());
  setInAppDragActive(false);
});

describe("where no drive is on screen (Recent Files, the drive list, Shared Drives)", () => {
  it("asks where, opening on the drive synced here, and copies the files into the folder picked", async () => {
    onView({ destination: { kind: "choose" }, name: "Drive" });
    await mount();
    await drop(["/Users/me/a.png", "/Users/me/b.pdf"]);
    const picker = screen.getByRole("dialog", { name: "Upload 2 files" });
    expect(picker).toHaveAttribute("data-start", "default");
    expect(room.calls).toEqual([]);
    folder.path = "Projects/2026";
    await act(async () => screen.getByRole("button", { name: "to default" }).click());
    // The plan is asked about the drive the files go to.
    expect(room.calls).toEqual([["file-upload", false, "default"]]);
    expect(synced.files).toHaveBeenCalledWith(
      expect.objectContaining({ syncPath: "/Users/me/Hippius", subfolder: "Projects/2026", paths: ["/Users/me/a.png", "/Users/me/b.pdf"] }),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("needs no folder synced here: a drive online takes the files straight to the server", async () => {
    drives.list = [{ label: "Photos", name: "Photos", remote: true, syncPath: null, shared: false }];
    onView({ destination: { kind: "choose" }, name: "Drive" });
    await mount();
    await drop(["/Users/me/a.png"]);
    expect(screen.getByRole("dialog", { name: 'Upload "a.png"' })).toHaveAttribute("data-start", "Photos");
    folder.path = "2026";
    await act(async () => screen.getByRole("button", { name: "to Photos" }).click());
    expect(remote.files).toHaveBeenCalledWith(
      expect.objectContaining({ account: "5Account", label: "Photos", parentPath: "2026", paths: ["/Users/me/a.png"] }),
    );
    expect(mutated).toHaveBeenCalled();
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it("uploads a dropped folder where it is picked, at a drive's top level too", async () => {
    classified.folders = new Set(["/Users/me/Trip"]);
    onView({ destination: { kind: "choose" }, name: "Drive" });
    await mount();
    await drop(["/Users/me/Trip"]);
    expect(screen.getByRole("dialog", { name: 'Upload "Trip"' })).toBeInTheDocument();
    await act(async () => screen.getByRole("button", { name: "to Photos" }).click());
    expect(room.calls).toEqual([["folder-upload", false, "Photos"]]);
    expect(remote.folder).toHaveBeenCalledWith(
      expect.objectContaining({ label: "Photos", parentPath: undefined, folderPath: "/Users/me/Trip" }),
    );
  });

  it("uploads nothing when the picked drive has no room", async () => {
    onView({ destination: { kind: "choose" }, name: "Drive" });
    await mount();
    await drop(["/Users/me/a.png"]);
    room.allowed = false;
    await act(async () => screen.getByRole("button", { name: "to default" }).click());
    expect(synced.files).not.toHaveBeenCalled();
  });

  it("says so when the account has no drive at all", async () => {
    drives.list = [];
    onView({ destination: { kind: "choose" }, name: "Drive" });
    await mount();
    await drop(["/Users/me/a.png"]);
    expect(toast.warning).toHaveBeenCalledWith(NO_DRIVE_FOR_DROP);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("inside a drive synced here", () => {
  it("opens the Upload File dialog on that drive, without asking", async () => {
    onView({ destination: { kind: "local", label: "Photos" }, name: "Photos" });
    await mount();
    await drop(["/Users/me/a.png"]);
    expect(screen.getByRole("dialog", { name: "Upload File" })).toHaveAttribute(
      "data-drive",
      "Photos",
    );
  });

  it("uploads into the folder that is open", async () => {
    onView({
      destination: {
        kind: "local",
        label: "Photos",
        folder: { name: "2024", subfolder: "Trips/2024", syncBasePath: "/u/Photos" },
      },
      name: "2024",
    });
    await mount();
    await drop(["/Users/me/a.png"]);
    expect(screen.getByRole("dialog", { name: "Upload File" })).toHaveAttribute(
      "data-folder",
      "Trips/2024",
    );
  });

  it("hands a dropped folder to the drive's own folder dialog", async () => {
    classified.folders = new Set(["/Users/me/Trip"]);
    const openFolder = vi.fn();
    onView({ destination: { kind: "local", label: "Photos" }, name: "Photos", openFolder });
    await mount();
    await drop(["/Users/me/Trip"]);
    expect(openFolder).toHaveBeenCalledWith("/Users/me/Trip");
    expect(toast.info).not.toHaveBeenCalled();
  });

  it("says which folder is used when several are dropped", async () => {
    classified.folders = new Set(["/a", "/b"]);
    const openFolder = vi.fn();
    onView({ destination: { kind: "local", label: "Photos" }, name: "Photos", openFolder });
    await mount();
    await drop(["/a", "/b"]);
    expect(openFolder).toHaveBeenCalledWith("/a");
    expect(toast.info).toHaveBeenCalledWith("Only the first dropped folder will be used.");
  });
});

describe("inside a drive that is not synced here", () => {
  it("uploads the files straight to that drive's folder", async () => {
    const onUploaded = vi.fn();
    onView({
      destination: { kind: "remote", label: "Work", parentPath: "Clients" },
      name: "Clients",
      onUploaded,
    });
    await mount();
    await drop(["/Users/me/a.png"]);
    expect(remote.files).toHaveBeenCalledWith(
      expect.objectContaining({
        account: "5Account",
        label: "Work",
        parentPath: "Clients",
        paths: ["/Users/me/a.png"],
      }),
    );
    expect(onUploaded).toHaveBeenCalled();
    expect(mutated).toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("uploads a dropped folder straight there too", async () => {
    classified.folders = new Set(["/Users/me/Trip"]);
    onView({ destination: { kind: "remote", label: "shared:5Abc~f00" }, name: "Team" });
    await mount();
    await drop(["/Users/me/Trip"]);
    expect(remote.folder).toHaveBeenCalledWith(
      expect.objectContaining({ label: "shared:5Abc~f00", folderPath: "/Users/me/Trip" }),
    );
    // The drive is named, so a drive shared with this account is judged on
    // its owner's room, not this account's plan.
    expect(room.calls).toEqual([["folder-upload", false, "shared:5Abc~f00"]]);
  });
});

describe("a drop that cannot upload says why", () => {
  it("refuses a Viewer on a shared drive with the role's words", async () => {
    onView({
      destination: { kind: "remote", label: "shared:5Abc~f00" },
      name: "Team",
      writeRefusal: "You have Viewer access to this drive.",
    });
    await mount();
    await drop(["/Users/me/a.png"]);
    expect(toast.error).toHaveBeenCalledWith("You have Viewer access to this drive.");
    expect(remote.files).not.toHaveBeenCalled();
  });

  it("refuses a drive with no folder on this computer", async () => {
    onView({ destination: null, name: "Photos", blockedReason: "Set it up first." });
    await mount();
    await drop(["/Users/me/a.png"]);
    expect(toast.error).toHaveBeenCalledWith("Set it up first.");
  });

  it("opens nothing when the plan has no room (the plan dialog explains)", async () => {
    room.allowed = false;
    onView({ destination: { kind: "choose" }, name: "Drive", storageBlocked: true });
    await mount();
    await drop(["/Users/me/a.png"]);
    expect(room.calls).toEqual([["file-upload", true, null]]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("says so when nothing dropped could be read", async () => {
    classified.unreadable = new Set(["/gone"]);
    onView({ destination: { kind: "choose" }, name: "Drive" });
    await mount();
    await drop(["/gone"]);
    expect(toast.error).toHaveBeenCalledWith(
      "Couldn't read what was dropped. Try again, or use the Upload button.",
    );
  });

  it("uploads the files of a mixed drop and says the folders were skipped", async () => {
    classified.folders = new Set(["/dir"]);
    onView({ destination: { kind: "choose" }, name: "Drive" });
    await mount();
    await drop(["/a.png", "/dir"]);
    expect(screen.getByRole("dialog", { name: 'Upload "a.png"' })).toBeInTheDocument();
    expect(toast.info).toHaveBeenCalledWith(
      'Folders were skipped. Use "Upload Folder" to upload a folder.',
    );
  });
});

// Upload files and Upload folder outside a drive folder (the New menus,
// the right-click menus, the empty states): the same picker, then the
// system's dialog for what to upload. No folder synced here is needed.
describe("an upload from a New menu", () => {
  it("asks where, then which files, and uploads them to the folder picked online", async () => {
    drives.list = [{ label: "Photos", name: "Photos", remote: true, syncPath: null, shared: false }];
    await mount();
    await act(async () => requestUploadPicker("files"));
    expect(screen.getByRole("dialog", { name: "Upload files" })).toHaveAttribute("data-start", "Photos");
    chosen.paths = ["/Users/me/a.png", "/Users/me/b.pdf"];
    folder.path = "2026";
    await act(async () => screen.getByRole("button", { name: "to Photos" }).click());
    expect(chosen.kinds).toEqual(["files"]);
    expect(room.calls).toEqual([["file-upload", false, "Photos"]]);
    expect(remote.files).toHaveBeenCalledWith(
      expect.objectContaining({ label: "Photos", parentPath: "2026", paths: ["/Users/me/a.png", "/Users/me/b.pdf"] }),
    );
  });

  it("copies a chosen folder into a drive synced here", async () => {
    await mount();
    await act(async () => requestUploadPicker("folder"));
    expect(screen.getByRole("dialog", { name: "Upload a folder" })).toBeInTheDocument();
    chosen.paths = ["/Users/me/Trip"];
    await act(async () => screen.getByRole("button", { name: "to default" }).click());
    expect(chosen.kinds).toEqual(["folder"]);
    expect(synced.folder).toHaveBeenCalledWith(
      expect.objectContaining({ syncPath: "/Users/me/Hippius", subfolder: "", folderPath: "/Users/me/Trip" }),
    );
  });

  it("uploads nothing when the system dialog is closed", async () => {
    await mount();
    await act(async () => requestUploadPicker("files"));
    await act(async () => screen.getByRole("button", { name: "to default" }).click());
    expect(room.calls).toEqual([]);
    expect(synced.files).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("drops that belong to something else", () => {
  it("never treats a row dragged inside the app as an upload", async () => {
    onView({ destination: { kind: "choose" }, name: "Drive" });
    await mount();
    setInAppDragActive(true);
    await dragIn(["/a.png"]);
    expect(screen.queryByTestId("os-drop-overlay")).not.toBeInTheDocument();
    await drop(["/a.png"]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(room.calls).toEqual([]);
  });

  it("leaves a drop to an open dialog with its own drop area", async () => {
    onView({ destination: { kind: "choose" }, name: "Drive" });
    await mount();
    const release = claimOsDrops();
    await drop(["/a.png"]);
    release();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("does nothing on a page that takes no drops", async () => {
    await mount();
    await dragIn(["/a.png"]);
    expect(screen.queryByTestId("os-drop-overlay")).not.toBeInTheDocument();
    await drop(["/a.png"]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("the drag overlay", () => {
  it("names the destination where a drop will be taken, and goes on leave", async () => {
    onView({ destination: { kind: "local", label: "Photos" }, name: "Photos" });
    await mount();
    await dragIn(["/a.png"]);
    expect(screen.getByTestId("os-drop-overlay")).toHaveTextContent("Photos");
    await act(async () => drag.handler?.({ payload: { type: "leave" } }));
    expect(screen.queryByTestId("os-drop-overlay")).not.toBeInTheDocument();
  });

  it("is not shown where the drop will be refused", async () => {
    onView({ destination: { kind: "choose" }, name: "Drive", writeRefusal: "No." });
    await mount();
    await dragIn(["/a.png"]);
    expect(screen.queryByTestId("os-drop-overlay")).not.toBeInTheDocument();
  });
});

describe("files dropped on the tray popover", () => {
  it("are taken once a view that takes drops is on screen", async () => {
    await mount();
    parkTrayDrop(["/Users/me/a.png"]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await act(async () => {
      onView({ destination: { kind: "choose" }, name: "Drive" });
      await new Promise((r) => setTimeout(r, 0));
    });
    await vi.waitFor(() => expect(screen.getByRole("dialog", { name: 'Upload "a.png"' })).toBeInTheDocument());
  });
});
