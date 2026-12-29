import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";

// Files dropped on the main window from the OS, on every view that takes
// them: Overview, the drive list and Shared Drives open the short upload
// dialog with the drop in it and the drive in its select, online or on this
// computer, with no folder synced here needed; inside a drive (local or
// remote) and inside its folders the drop goes there. The Tauri webview drop event is mocked; so are the upload dialogs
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

// The account's drives online, as the upload dialogs' select reads them.
// `shared` are the drives shared with it that it can add to, not synced here.
const online = vi.hoisted(() => ({ labels: [] as string[], fail: false, asked: 0, shared: [] as string[] }));

// Roles on drives shared with this account, by the label synced here.
const roles = vi.hoisted(() => ({ map: new Map<string, string>() }));
vi.mock("@/app/lib/hooks/useSharedDriveRoles", () => ({ useSharedDriveRoles: () => roles.map }));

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
  useQueryClient: () => ({
    fetchQuery: async ({ queryKey }: { queryKey: unknown[] }) => {
      if (queryKey[0] === "sharedUploadTargets") return online.shared.map((label) => ({ label, name: label }));
      online.asked += 1;
      if (online.fail) throw new Error("offline");
      return online.labels.map((label) => ({ label }));
    },
  }),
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

vi.mock("@/app/components/page-sections/drive/FolderToFolderUploadDialog", () => ({
  default: (props: { open: boolean; initialFolderPath?: string; subFolderPath?: string; syncBasePath?: string; driveLabel?: string | null }) =>
    props.open ? (
      <div
        role="dialog"
        aria-label="Upload Folder Into"
        data-path={props.initialFolderPath}
        data-folder={props.subFolderPath}
        data-base={props.syncBasePath}
        data-drive={props.driveLabel ?? ""}
      />
    ) : null,
}));

// Sync a folder, opened for an account with no drive yet.
vi.mock("@/app/components/page-sections/settings/AddLocalFolderDialog", () => ({
  AddLocalFolderDialog: (props: { open: boolean; initialPath?: string }) =>
    props.open ? <div role="dialog" aria-label="Sync a folder" data-path={props.initialPath ?? ""} /> : null,
}));

import OsDropHost, { NO_DRIVE_FOR_DROP } from "../OsDropHost";
import { requestUploadPicker } from "@/app/lib/drive/uploadDialogRequest";
import {
  claimOsDrops,
  destinationIntoFolder,
  registerOsDropTarget,
  type OsDropDestination,
  type OsDropTarget,
} from "@/app/lib/drive/osDrop";
import { setInAppDragActive } from "@/app/lib/drive-move/inAppDrag";
import { parkTrayDrop } from "@/app/lib/tray/trayDrop";
import { driveStatusesAtom, type DriveEntry } from "@/app/lib/global-atoms/unpinAtoms";
import { rememberUploadDrive } from "@/app/lib/drive/lastUploadDrive";

const cleanups: Array<() => void> = [];
function onView(target: OsDropTarget) {
  cleanups.push(registerOsDropTarget(() => target));
}

/** `syncedHere` are the drives synced on this computer, by label. */
async function mount(syncedHere: string[] = []) {
  const store = createStore();
  store.set(
    driveStatusesAtom,
    new Map<string, DriveEntry>(
      syncedHere.map((label) => [label, { folderName: label, path: `/Users/me/${label}`, status: { kind: "active" } }]),
    ),
  );
  render(
    <Provider store={store}>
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
  roles.map = new Map();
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
  online.labels = [];
  online.fail = false;
  online.asked = 0;
  online.shared = [];
  window.localStorage.clear();
});
afterEach(() => {
  cleanups.splice(0).forEach((fn) => fn());
  setInAppDragActive(false);
});

describe("where no drive is on screen (Overview, the drive list, Shared Drives)", () => {
  const choose: OsDropTarget = { destination: { kind: "choose" }, name: "Drive" };

  // The same short dialog as Upload files in the New menus, with the drop in it.
  it("opens the short files dialog with the dropped files, the drive left to its select", async () => {
    onView(choose);
    await mount(["default", "work"]);
    await drop(["/Users/me/a.png", "/Users/me/b.pdf"]);
    const dialog = screen.getByRole("dialog", { name: "Upload File" });
    expect(dialog).toHaveAttribute("data-paths", "/Users/me/a.png,/Users/me/b.pdf");
    expect(dialog).toHaveAttribute("data-drive", "");
    // Uploading nested in a folder is for drops inside a drive.
    expect(dialog).toHaveAttribute("data-folder", "");
    expect(room.calls).toEqual([]);
    expect(online.asked).toBe(0);
  });

  it("opens on the drive last uploaded to", async () => {
    rememberUploadDrive("5Account", "work");
    onView(choose);
    await mount(["default", "work"]);
    await drop(["/Users/me/a.png"]);
    expect(screen.getByRole("dialog", { name: "Upload File" })).toHaveAttribute("data-drive", "work");
  });

  // Files put in a Viewer's drive would be refused, so it is never the one chosen.
  it("never opens on a drive shared with the account as Viewer", async () => {
    roles.map = new Map([["client", "reader"]]);
    rememberUploadDrive("5Account", "client");
    onView(choose);
    await mount(["default", "client"]);
    await drop(["/Users/me/a.png"]);
    expect(screen.getByRole("dialog", { name: "Upload File" })).toHaveAttribute("data-drive", "");
  });

  it("opens the short folder dialog with the dropped folder, after asking about room", async () => {
    classified.folders = new Set(["/Users/me/Trip"]);
    onView(choose);
    await mount(["default"]);
    await drop(["/Users/me/Trip"]);
    expect(screen.getByRole("dialog", { name: "Upload Folder" })).toHaveAttribute("data-path", "/Users/me/Trip");
    expect(room.calls).toEqual([["folder-upload", false, null]]);
  });

  it("opens nothing for a folder when the plan has no room", async () => {
    classified.folders = new Set(["/Users/me/Trip"]);
    room.allowed = false;
    onView(choose);
    await mount(["default"]);
    await drop(["/Users/me/Trip"]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("asks about room first for files only where the view knows it is full", async () => {
    room.allowed = false;
    onView({ ...choose, storageBlocked: true });
    await mount(["default"]);
    await drop(["/Users/me/a.png"]);
    expect(room.calls).toEqual([["file-upload", true, null]]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("needs no folder synced here: a drive online is enough", async () => {
    online.labels = ["Photos"];
    onView(choose);
    await mount();
    await drop(["/Users/me/a.png"]);
    expect(screen.getByRole("dialog", { name: "Upload File" })).toHaveAttribute("data-paths", "/Users/me/a.png");
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it("says so when the account has no drive at all, with the way to one", async () => {
    onView(choose);
    await mount();
    await drop(["/Users/me/a.png"]);
    expect(toast.warning).toHaveBeenCalledWith(NO_DRIVE_FOR_DROP, {
      action: expect.objectContaining({ label: "Sync a folder" }),
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    // The toast's button opens Sync a folder, nothing chosen yet.
    const [, options] = toast.warning.mock.calls[0] as [string, { action: { onClick: () => void } }];
    act(() => options.action.onClick());
    expect(screen.getByRole("dialog", { name: "Sync a folder" })).toHaveAttribute("data-path", "");
  });

  // The folder dropped becomes the first drive, after the same Sync a
  // folder dialog the buttons open, never an upload with nowhere to go.
  it("opens Sync a folder with a dropped folder when the account has no drive", async () => {
    classified.folders = new Set(["/Users/me/Trip"]);
    onView(choose);
    await mount();
    await drop(["/Users/me/Trip"]);
    expect(screen.getByRole("dialog", { name: "Sync a folder" })).toHaveAttribute("data-path", "/Users/me/Trip");
    expect(screen.queryByRole("dialog", { name: "Upload Folder" })).not.toBeInTheDocument();
    expect(toast.warning).not.toHaveBeenCalled();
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
    await mount(["default"]);
    await drop(["/a.png", "/dir"]);
    expect(screen.getByRole("dialog", { name: "Upload File" })).toHaveAttribute("data-paths", "/a.png");
    expect(toast.info).toHaveBeenCalledWith(
      'Folders were skipped. Use "Upload folder" to upload a folder.',
    );
  });
});

// Upload files and Upload folder outside a drive folder (the New menus,
// the right-click menus, the empty states, the tray): the short dialog a
// drive's own Upload buttons open, choose or drop first, the drive in its
// "Upload to" select. No folder synced here is needed.
describe("an upload from a New menu", () => {
  it("opens the short folder dialog at once, on the first drive synced here", async () => {
    await mount(["default", "work"]);
    await act(async () => requestUploadPicker("folder"));
    const dialog = screen.getByRole("dialog", { name: "Upload Folder" });
    // No drive named: the select opens on the first drive synced here.
    expect(dialog).toHaveAttribute("data-drive", "");
    // Nothing chosen yet: the dialog asks for the folder.
    expect(dialog).toHaveAttribute("data-path", "");
    expect(online.asked).toBe(0);
    expect(screen.queryByRole("dialog", { name: "Upload a folder" })).not.toBeInTheDocument();
  });

  it("opens the files dialog with nothing chosen yet", async () => {
    await mount(["default"]);
    await act(async () => requestUploadPicker("files"));
    expect(screen.getByRole("dialog", { name: "Upload File" })).toHaveAttribute("data-paths", "");
  });

  it("opens on the drive last uploaded to", async () => {
    rememberUploadDrive("5Account", "work");
    await mount(["default", "work"]);
    await act(async () => requestUploadPicker("folder"));
    expect(screen.getByRole("dialog", { name: "Upload Folder" })).toHaveAttribute("data-drive", "work");
    expect(online.asked).toBe(0);
  });

  it("checks a last drive that is not synced here against the drives online", async () => {
    rememberUploadDrive("5Account", "Photos");
    online.labels = ["Photos"];
    await mount(["default"]);
    await act(async () => requestUploadPicker("files"));
    expect(screen.getByRole("dialog", { name: "Upload File" })).toHaveAttribute("data-drive", "Photos");
  });

  // The old drop picker offered them; Upload to does too, and remembers one.
  it("opens on a drive shared with the account that it last uploaded to", async () => {
    rememberUploadDrive("5Account", "shared:5Ann~feedfacecafebeef");
    online.shared = ["shared:5Ann~feedfacecafebeef"];
    await mount(["default"]);
    await act(async () => requestUploadPicker("files"));
    expect(screen.getByRole("dialog", { name: "Upload File" })).toHaveAttribute(
      "data-drive",
      "shared:5Ann~feedfacecafebeef",
    );
  });

  it("opens with only a shared drive to upload to, when the account's own cannot be listed", async () => {
    online.fail = true;
    online.shared = ["shared:5Ann~feedfacecafebeef"];
    await mount();
    await act(async () => requestUploadPicker("folder"));
    expect(screen.getByRole("dialog", { name: "Upload Folder" })).toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("forgets a last drive that is gone", async () => {
    rememberUploadDrive("5Account", "Old");
    online.labels = ["Photos"];
    await mount(["default"]);
    await act(async () => requestUploadPicker("folder"));
    expect(screen.getByRole("dialog", { name: "Upload Folder" })).toHaveAttribute("data-drive", "");
  });

  it("needs no drive synced here: one online is enough", async () => {
    online.labels = ["Photos"];
    await mount();
    await act(async () => requestUploadPicker("folder"));
    expect(screen.getByRole("dialog", { name: "Upload Folder" })).toBeInTheDocument();
  });

  it("says so when the account has no drive at all", async () => {
    await mount();
    await act(async () => requestUploadPicker("files"));
    expect(toast.warning).toHaveBeenCalledWith(NO_DRIVE_FOR_DROP, {
      action: expect.objectContaining({ label: "Sync a folder" }),
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  // Upload folder from a menu has no folder picked yet, so it is told the
  // way rather than handed a dialog for something it did not ask.
  it("tells an Upload folder with no drive the way to one", async () => {
    await mount();
    await act(async () => requestUploadPicker("folder"));
    expect(toast.warning).toHaveBeenCalledWith(NO_DRIVE_FOR_DROP, expect.anything());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("says so when the drives cannot be listed and none is synced here", async () => {
    online.fail = true;
    await mount();
    await act(async () => requestUploadPicker("folder"));
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("Couldn't list your drives"));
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
    // One line, in the pill: where the drop goes.
    expect(screen.getByTestId("os-drop-overlay")).toHaveTextContent(/^Drop to upload to Photos$/);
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
    await mount(["default"]);
    parkTrayDrop(["/Users/me/a.png"]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await act(async () => {
      onView({ destination: { kind: "choose" }, name: "Drive" });
      await new Promise((r) => setTimeout(r, 0));
    });
    await vi.waitFor(() =>
      expect(screen.getByRole("dialog", { name: "Upload File" })).toHaveAttribute("data-paths", "/Users/me/a.png"),
    );
  });
});

// As on drive.hippius.com: a folder row lights while files are dragged over
// it and takes them, into that folder of the same drive.
describe("files dropped on a folder row", () => {
  let row: HTMLElement;
  const realFromPoint = document.elementFromPoint;
  beforeEach(() => {
    row = document.createElement("div");
    row.setAttribute("data-os-drop-folder", "Projects/Website");
    const name = document.createElement("span");
    row.appendChild(name);
    document.body.appendChild(row);
    document.elementFromPoint = () => name;
  });
  afterEach(() => {
    row.remove();
    document.elementFromPoint = realFromPoint;
  });
  const inDrive = (destination: OsDropDestination, more: Partial<OsDropTarget> = {}): OsDropTarget => ({
    destination,
    name: "Hippius",
    intoFolder: (path) => destinationIntoFolder(destination, path, "/Users/me/Hippius"),
    ...more,
  });

  it("lights the row and names its folder while the drag is over it", async () => {
    onView(inDrive({ kind: "local", label: "default" }));
    await mount(["default"]);
    await dragIn(["/Users/me/a.png"]);
    expect(row).toHaveAttribute("data-os-drop-over");
    expect(screen.getByTestId("os-drop-overlay")).toHaveTextContent("Website");
    await act(async () => drag.handler?.({ payload: { type: "leave" } }));
    expect(row).not.toHaveAttribute("data-os-drop-over");
  });

  it("puts dropped files into that folder of a drive synced here", async () => {
    const openFolder = vi.fn();
    onView(inDrive({ kind: "local", label: "default" }, { openFolder }));
    await mount(["default"]);
    await drop(["/Users/me/a.png"]);
    const dialog = screen.getByRole("dialog", { name: "Upload File" });
    expect(dialog).toHaveAttribute("data-folder", "Projects/Website");
    expect(row).not.toHaveAttribute("data-os-drop-over");
  });

  it("puts a dropped folder into that folder, not the one open", async () => {
    classified.folders = new Set(["/Users/me/Trip"]);
    const openFolder = vi.fn();
    onView(inDrive({ kind: "local", label: "default" }, { openFolder }));
    await mount(["default"]);
    await drop(["/Users/me/Trip"]);
    expect(openFolder).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog", { name: "Upload Folder Into" });
    expect(dialog).toHaveAttribute("data-path", "/Users/me/Trip");
    expect(dialog).toHaveAttribute("data-folder", "Projects/Website");
    expect(dialog).toHaveAttribute("data-base", "/Users/me/Hippius");
    expect(dialog).toHaveAttribute("data-drive", "default");
  });

  it("uploads into that folder on the server in a drive not synced here", async () => {
    onView(inDrive({ kind: "remote", label: "Photos" }));
    await mount();
    await drop(["/Users/me/a.png"]);
    expect(remote.files).toHaveBeenCalledWith(
      expect.objectContaining({ label: "Photos", parentPath: "Projects/Website", paths: ["/Users/me/a.png"] }),
    );
  });

  it("is only the view's own drop where the view's rows take none", async () => {
    onView({ destination: { kind: "local", label: "default" }, name: "Hippius" });
    await mount(["default"]);
    await dragIn(["/Users/me/a.png"]);
    expect(row).not.toHaveAttribute("data-os-drop-over");
    await drop(["/Users/me/a.png"]);
    expect(screen.getByRole("dialog", { name: "Upload File" })).toHaveAttribute("data-folder", "");
  });
});

