import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
import { toast } from "sonner";
import { fireEvent, render, screen } from "@testing-library/react";
import TableActionMenu from "@/app/components/ui/alt-table/TableActionMenu";
import { buildFolderActions } from "../buildFolderActions";
import type { FolderRow } from "../folderRows";
import type { SyncFolder, RemoteFolder } from "@/app/lib/types/sync-folder";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

// These tests are about REACHABILITY given the feature is on -- whether a
// handler is wired, whether the row is own or member. The lane the flag
// happens to be gated to is a separate decision, pinned in
// `buildChannel.test.ts`; without this mock these tests silently become
// assertions about the release lane and fail the moment it changes.
vi.mock("@/app/lib/featureFlags", () => ({
  SHARED_DRIVES_ENABLED: true,
  FOLDER_ROLES_ENABLED: false,
}));

const localRow = (over: Partial<SyncFolder> = {}): FolderRow => {
  const folder: SyncFolder = {
    id: "drive-1",
    folderName: "chains",
    localPath: "/Users/a/chains",
    isLocal: true,
    status: "syncing",
    ...over,
  };
  return {
    id: folder.id,
    folderName: folder.folderName,
    presence: "on-this-device",
    status: folder.status,
    lastModified: 1,
    ownerSs58: folder.ownerSs58,
    local: folder,
  };
};

const remoteRow = (): FolderRow => {
  const folder: RemoteFolder = {
    folderName: "Camera Uploads",
    deviceName: "Pixel",
    lastModified: 1,
    fileCount: 1,
    totalBytes: 1,
    origin: { kind: "otherDevice" },
  };
  return {
    id: folder.folderName,
    folderName: folder.folderName,
    presence: "other-device",
    lastModified: 1,
    remote: folder,
  };
};

/** Every handler wired, the way both real call sites wire them. */
const allHandlers = () => ({
  onOpen: vi.fn(),
  onPause: vi.fn(),
  onResume: vi.fn(),
  onManageExclusions: vi.fn(),
  onRemove: vi.fn(),
  onDeleteFromServer: vi.fn(),
  onSyncRemote: vi.fn(),
  onBrowseRemote: vi.fn(),
  onBrowseLocal: vi.fn(),
  onShareDrive: vi.fn(),
});

const titles = (row: FolderRow): string[] =>
  buildFolderActions(row, allHandlers()).map((i) => String(i.itemTitle));

describe("buildFolderActions — local rows", () => {
  // Collapsing three sections into one list rebuilt this menu, and the
  // rebuild silently dropped items. Nothing failed: they just stopped
  // existing. Pinned so a future rebuild has to notice.
  it("keeps every action the sectioned list offered", () => {
    const items = titles(localRow());
    expect(items).toContain("Pause syncing");
    expect(items.some((t) => t.startsWith("Open in "))).toBe(true);
    expect(items).toContain("Sync exclusions");
    expect(items).toContain("Delete from Hippius");
    expect(items).toContain("Stop syncing on this device");
  });

  /**
   * "Choose what syncs" opens the selective-sync picker, which answers
   * "which parts of this do I want on this computer?". A drive already
   * synced here has answered it — Open shows the files, and a second
   * item that sounds like "look inside" but is really a sync setting was
   * the most confusing pair in this menu.
   *
   * It stays on REMOTE rows, where the question is still open.
   */
  it("does not offer the selective-sync picker on a drive already synced here", () => {
    expect(titles(localRow())).not.toContain("Choose what syncs");
  });

  it("offers Resume on a paused drive", () => {
    expect(titles(localRow({ status: "paused" }))).toContain("Resume syncing");
  });
});

describe("buildFolderActions — member drives", () => {
  const MEMBER = "5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty";

  // The protections in folderMenuGating exist because the backend keys a
  // delete by the wrong identity for a member row. A menu rebuilt outside
  // that resolver is exactly how they come back.
  it("never offers a member row Delete from Server", () => {
    expect(titles(localRow({ ownerSs58: MEMBER }))).not.toContain("Delete from Server");
  });

  it("never offers a member row the exclusions store", () => {
    expect(titles(localRow({ ownerSs58: MEMBER }))).not.toContain("Excluded from Sync");
  });

  it("words a member row's remove as leaving", () => {
    const items = titles(localRow({ ownerSs58: MEMBER }));
    expect(items).toContain("Leave shared drive");
    expect(items).not.toContain("Remove from Sync");
  });
});

describe("buildFolderActions — remote rows", () => {
  it("offers the remote actions and none of the local ones", () => {
    const items = titles(remoteRow());
    expect(items).toContain("Sync to this computer");
    expect(items).toContain("Choose what syncs");
    expect(items).toContain("Delete from Hippius");
    // Nothing on disk to pause, exclude from, or reveal.
    expect(items).not.toContain("Pause syncing");
    expect(items).not.toContain("Sync exclusions");
    expect(items.some((t) => t.startsWith("Open in "))).toBe(false);
  });
});

describe("buildFolderActions — unwired handlers", () => {
  // A surface that wires nothing must render an empty menu rather than
  // items that do nothing when clicked.
  it("omits an action whose handler is absent", () => {
    const items = buildFolderActions(localRow(), {}).map((i) => String(i.itemTitle));
    expect(items).not.toContain("Choose what syncs");
    expect(items).not.toContain("Delete from Hippius");
  });
});

/**
 * Choosing a menu item must not also count as a click on the row.
 *
 * The menu content is portalled, but React bubbles synthetic events through
 * the React tree, so the row's `onClick` saw every menu click, and on the
 * folder list that opens the drive: Pause ran and the navigation immediately
 * replaced the dialog it had opened.
 */
describe("a menu click stays in the menu", () => {
  const openMenu = () => {
    const onRow = vi.fn();
    const pause = vi.fn();
    const remove = vi.fn();
    render(
      <div onClick={onRow}>
        <TableActionMenu
          dropdownTitle=""
          open
          items={[
            { icon: null, itemTitle: "Pause syncing", onItemClick: pause },
            { icon: null, itemTitle: "Delete", onItemClick: remove, disabled: true, tooltip: "Not yet" },
          ]}
        >
          <button type="button">More</button>
        </TableActionMenu>
      </div>,
    );
    return { onRow, pause, remove };
  };

  it("runs the item without clicking the row", () => {
    const { onRow, pause } = openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Pause syncing" }));
    expect(pause).toHaveBeenCalledOnce();
    expect(onRow).not.toHaveBeenCalled();
  });

  // A disabled item takes no pointer, so the click lands on the wrapper that
  // carries its reason.
  it("does nothing on a disabled item, nor on the row under it", () => {
    const { onRow, remove } = openMenu();
    fireEvent.click(screen.getByTitle("Not yet"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    expect(remove).not.toHaveBeenCalled();
    expect(onRow).not.toHaveBeenCalled();
  });

  // The row still guards on the trigger, for the click that opens the menu
  // (`DriveRow.test.tsx` clicks it).
  it("the row does not treat the trigger as an open", () => {
    const row = readFileSync(join(here, "../DriveRow.tsx"), "utf8");
    expect(row).toContain("closest(`.${ROW_ACTION_AREA}`)");
  });
});

describe("Share drive reachability", () => {
  // The item was gated on a handler no call site ever passed, so it could
  // never appear -- the whole feature was unreachable from the folder list.
  it("offers Share drive on an own local drive when a handler is wired", () => {
    const items = buildFolderActions(localRow(), {
      onShareDrive: vi.fn(),
      planSupportsSharedDrives: true,
    });
    expect(items.map((i) => i.itemTitle)).toContain("Share drive");
  });

  // A drive owned on the server but not synced HERE -- synced from another
  // machine, or never synced locally. Sharing needs no local row.
  it("offers Share drive on a cloud-only drive this account owns", () => {
    const items = buildFolderActions(remoteRow(), {
      onShareRemoteDrive: vi.fn(),
      planSupportsSharedDrives: true,
    });
    expect(items.map((i) => i.itemTitle)).toContain("Share drive");
  });

  // Hiding it hid the feature's existence from exactly the people who would
  // pay for it. The mint dialog turns an unentitled plan into an upgrade
  // prompt that names the plans, so the control stays reachable.
  it("still offers it on either row when the plan does not include shared drives", () => {
    const local = buildFolderActions(localRow(), {
      onShareDrive: vi.fn(),
      planSupportsSharedDrives: false,
    });
    const remote = buildFolderActions(remoteRow(), {
      onShareRemoteDrive: vi.fn(),
      planSupportsSharedDrives: false,
    });
    expect(local.map((i) => i.itemTitle)).toContain("Share drive");
    expect(remote.map((i) => i.itemTitle)).toContain("Share drive");
  });
});

// An online drive is named to Rust by its name alone, so with two of one name
// every change could land on the other.
describe("an online drive whose name another one has", () => {
  it("can be opened, and refuses everything else with a reason", () => {
    const handlers = {
      onOpen: vi.fn(),
      onSyncRemote: vi.fn(),
      onBrowseRemote: vi.fn(),
      onShareRemoteDrive: vi.fn(),
      onDeleteFromServer: vi.fn(),
    };
    const run = (row: FolderRow) =>
      buildFolderActions(row, handlers).forEach((item) => item.onItemClick?.());

    run({ ...remoteRow(), sharesItsName: true });
    const { onOpen, ...changes } = handlers;
    expect(onOpen).toHaveBeenCalledTimes(1);
    for (const change of Object.values(changes)) expect(change).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledTimes(4);
    expect(toast.error).toHaveBeenLastCalledWith("You have two drives called “Camera Uploads”", expect.anything());

    run(remoteRow());
    for (const change of Object.values(changes)) expect(change).toHaveBeenCalledTimes(1);
  });
});
