import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

import type { SyncStateReport } from "@/app/lib/sync/syncState";

// Rust's sync state, as the shared store hands it to the rows.
const syncState = vi.hoisted(() => ({ report: null as SyncStateReport | null }));
vi.mock("@/app/lib/sync/syncStateStore", () => ({
  useSyncStateReport: () => syncState.report,
}));

import FolderList from "../FolderList";
import type { FolderRow } from "../folderRows";
import type { SyncFolder } from "@/app/lib/types/sync-folder";

function localRow(over: Partial<SyncFolder> = {}): FolderRow {
  const folder: SyncFolder = {
    id: "drive",
    folderName: "Drive",
    localPath: "/Users/me/Drive",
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
    // Carried through so a row can be a member drive: `toFolderRows` copies
    // this from the sync folder, and the shared badge is what reads it.
    ownerSs58: folder.ownerSs58,
    local: folder,
  };
}

describe("FolderList hosted-root note", () => {
  it("says so under a drive rooted inside another provider's folder", () => {
    render(
      <FolderList
        rows={[
          localRow({
            id: "gd",
            folderName: "Design Work",
            localPath:
              "/Users/me/Library/CloudStorage/GoogleDrive-me@example.com/Design Work",
            hostedBy: { kind: "fileProvider", name: "Google Drive" },
          }),
        ]}
      />,
    );

    const note = screen.getByRole("note");
    expect(note).toHaveTextContent("inside Google Drive");
    expect(note).toHaveTextContent("Share with Hippius");
  });

  it("stays silent for a root Hippius owns", () => {
    render(<FolderList rows={[localRow({ id: "own", folderName: "Own" })]} />);
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
  });

  it("names a macOS special folder without claiming another provider will download files", () => {
    render(
      <FolderList
        rows={[
          localRow({
            id: "docs",
            folderName: "Documents",
            localPath: "/Users/me/Documents/Hippius",
            hostedBy: { kind: "specialFolder", name: "Documents" },
          }),
        ]}
      />,
    );

    const note = screen.getByRole("note");
    expect(note).toHaveTextContent("Documents");
    expect(note).toHaveTextContent("special");
    expect(note).not.toHaveTextContent("download each file");
  });
});

const OWNER = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY";

describe("shared drives in the list", () => {
  // A drive belonging to another account rendered identically to an owned one,
  // so there was nothing to say whose it was or what the viewer could do.
  it("marks a drive owned by another account", () => {
    render(
      <FolderList
        rows={[localRow({ id: "team-docs", folderName: "team-docs", ownerSs58: OWNER })]}
      />,
    );
    expect(screen.getByText(/Shared/)).toBeInTheDocument();
  });

  it("leaves an owned drive unmarked", () => {
    render(<FolderList rows={[localRow({ id: "own", folderName: "Mine" })]} />);
    expect(screen.queryByText(/Shared/)).not.toBeInTheDocument();
  });

  it("names the role when the membership listing has arrived", () => {
    render(
      <FolderList
        rows={[localRow({ id: "team-docs", folderName: "team-docs", ownerSs58: OWNER })]}
        rolesByLabel={new Map([["team-docs", "manager" as const]])}
      />,
    );
    expect(screen.getByText("Manager")).toBeInTheDocument();
  });

  // Rows and roles come from different sources. Showing "Shared with you" alone beats
  // withholding the badge until a second request lands, which would make the
  // row flicker between two meanings.
  it("still marks the drive when its role has not arrived", () => {
    render(
      <FolderList
        rows={[localRow({ id: "team-docs", folderName: "team-docs", ownerSs58: OWNER })]}
        rolesByLabel={new Map()}
      />,
    );
    expect(screen.getByText("Shared with you")).toBeInTheDocument();
  });

  // Two synced folders can have one name; only the sync label tells them apart.
  it("reads each drive's own role and sharing when two drives have one name", () => {
    const counts = { liveInviteCount: 0, totalInviteCount: 0 };
    const onManageAccess = vi.fn();
    render(
      <FolderList
        rows={[
          localRow({ id: "tags", folderName: "tags" }),
          localRow({ id: "tags-2", folderName: "tags" }),
        ]}
        sharingByLabel={
          new Map([
            ["tags", { memberCount: 0, ...counts }],
            ["tags-2", { memberCount: 2, ...counts }],
          ])
        }
        onManageAccess={onManageAccess}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Manage access" }));
    expect(onManageAccess).toHaveBeenCalledTimes(1);
    expect(onManageAccess.mock.calls[0][0].id).toBe("tags-2");
  });

  // The join is by sync label: the row's, and a membership's `localLabel`.
  it("does not borrow another drive's role", () => {
    render(
      <FolderList
        rows={[localRow({ id: "team-docs", folderName: "team-docs", ownerSs58: OWNER })]}
        rolesByLabel={new Map([["a-different-drive", "manager" as const]])}
      />,
    );
    expect(screen.getByText("Shared with you")).toBeInTheDocument();
    expect(screen.queryByText(/Manager/)).not.toBeInTheDocument();
  });

  it("names the owner in the badge tooltip", () => {
    render(
      <FolderList
        rows={[localRow({ id: "team-docs", folderName: "team-docs", ownerSs58: OWNER })]}
      />,
    );
    expect(screen.getByTitle(`Shared with you by ${OWNER}`)).toBeInTheDocument();
  });
});

describe("a drive the owner has shared", () => {
  // The gap: the badge only ever appeared on the receiving side, so an owner
  // could not tell a drive they had shared from a private one.
  it("says how many people an own drive reached", () => {
    render(
      <FolderList
        rows={[localRow({ id: "team-docs", folderName: "team-docs" })]}
        sharingByLabel={new Map([["team-docs", { memberCount: 3, liveInviteCount: 0, totalInviteCount: 0 }]])}
      />,
    );
    expect(screen.getByText("Shared with 3")).toBeInTheDocument();
  });

  it("leaves a private own drive unmarked", () => {
    render(
      <FolderList
        rows={[localRow({ id: "team-docs", folderName: "team-docs" })]}
        sharingByLabel={new Map([["team-docs", { memberCount: 0, liveInviteCount: 0, totalInviteCount: 0 }]])}
      />,
    );
    expect(screen.queryByText(/Shared/)).not.toBeInTheDocument();
  });

  // Not knowing must not read as "private".
  it("shows nothing while the count is still unknown", () => {
    render(
      <FolderList rows={[localRow({ id: "team-docs", folderName: "team-docs" })]} />,
    );
    expect(screen.queryByText(/Shared/)).not.toBeInTheDocument();
  });

  it("prefers the with-me reading on a drive owned by someone else", () => {
    render(
      <FolderList
        rows={[localRow({ id: "team-docs", folderName: "team-docs", ownerSs58: OWNER })]}
        rolesByLabel={new Map([["team-docs", "writer" as const]])}
        sharingByLabel={new Map([["team-docs", { memberCount: 9, liveInviteCount: 0, totalInviteCount: 0 }]])}
      />,
    );
    expect(screen.getByText("Editor")).toBeInTheDocument();
    expect(screen.queryByText(/Shared with 9/)).not.toBeInTheDocument();
  });
});

describe("where a drive is", () => {
  const remoteRow = (over: Partial<FolderRow> = {}): FolderRow => ({
    id: "Photos",
    folderName: "Photos",
    presence: "other-device",
    deviceName: "iPhone",
    lastModified: 1,
    ...over,
  });

  it("gives a drive on this computer its sync state and its path", () => {
    render(<FolderList rows={[localRow({ status: "paused" })]} />);
    expect(screen.getByText("Paused")).toBeInTheDocument();
    expect(screen.getByText("/Users/me/Drive")).toBeInTheDocument();
  });

  it("says where a drive that is only on the server is, with no sync state", () => {
    render(
      <FolderList
        rows={[
          remoteRow(),
          remoteRow({ id: "Old", folderName: "Old", presence: "not-synced-here", deviceName: undefined }),
        ]}
      />,
    );
    expect(screen.getByText("On iPhone")).toBeInTheDocument();
    expect(screen.getByText("Not synced here")).toBeInTheDocument();
    expect(screen.queryByText("Syncing")).not.toBeInTheDocument();
  });
});

describe("the sync state pill and date", () => {
  const now = Date.UTC(2026, 11, 29, 12, 0, 0);
  const reportFor = (state: SyncStateReport["state"], lastSyncedAt: number | null = null): SyncStateReport => ({
    state,
    lastSyncedAt,
    folders: [{ label: "drive", folderName: "Drive", state, lastSyncedAt }],
  });

  beforeEach(() => {
    vi.useFakeTimers({ now, toFake: ["Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
    syncState.report = null;
  });

  it.each([
    [{ kind: "upToDate" }, "Up to date"],
    [{ kind: "syncing", files: 12 }, "Syncing 12 files"],
    [{ kind: "paused" }, "Paused"],
    [{ kind: "offline" }, "Offline"],
    [{ kind: "storageFull" }, "Storage full"],
    [{ kind: "failed", files: 3 }, "3 can't sync"],
  ] as Array<[SyncStateReport["state"], string]>)("says %o as %s", (state, text) => {
    syncState.report = reportFor(state);
    render(<FolderList rows={[localRow()]} />);
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it("never claims an active drive is syncing before Rust has said so", () => {
    render(<FolderList rows={[localRow({ status: "syncing" })]} />);
    expect(screen.queryByText("Syncing")).not.toBeInTheDocument();
    expect(screen.queryByText("Up to date")).not.toBeInTheDocument();
  });

  it("dates the row by its last sync", () => {
    syncState.report = reportFor({ kind: "upToDate" }, now - 2 * 60_000);
    render(<FolderList rows={[localRow()]} />);
    expect(screen.getByText("Synced 2 min ago")).toBeInTheDocument();
  });

  it("gives the pill's words a darker shade of its tint", () => {
    syncState.report = reportFor({ kind: "upToDate" });
    render(<FolderList rows={[localRow()]} />);
    const pill = screen.getByText("Up to date").closest("span.inline-flex");
    expect(pill?.className).toContain("text-[#036b3c]");
    expect(pill?.className).toContain("bg-[#d7ebe2]");
  });
});

describe("opening a row", () => {
  it("opens from its name, which the keyboard reaches, and from the row", () => {
    const onOpenRow = vi.fn();
    render(<FolderList rows={[localRow()]} onOpenRow={onOpenRow} />);
    fireEvent.click(screen.getByRole("button", { name: "Open Drive" }));
    expect(onOpenRow).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText("/Users/me/Drive"));
    expect(onOpenRow).toHaveBeenCalledTimes(2);
  });
});

describe("a list that could not be read", () => {
  it("says so and tries again, rather than claiming there are no drives", () => {
    const onRetry = vi.fn();
    render(<FolderList rows={[]} emptyState={<p>No folders yet</p>} onRetry={onRetry} />);
    expect(screen.queryByText("No folders yet")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe("the row's menu", () => {
  // An icon alone: without a name a screen reader says only "button".
  it("is named for the drive it acts on", () => {
    render(
      <FolderList
        rows={[localRow({ id: "a", folderName: "team-docs" }), localRow({ id: "b", folderName: "Photos" })]}
        buildActions={() => [{ icon: null, itemTitle: "Open", onItemClick: vi.fn() }]}
      />,
    );
    expect(screen.getByRole("button", { name: "Actions for team-docs" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Actions for Photos" })).toBeInTheDocument();
  });
});

describe("Manage access on the row", () => {
  it("offers it on an own drive that has members", () => {
    const onManageAccess = vi.fn();
    render(
      <FolderList
        rows={[localRow({ id: "team-docs", folderName: "team-docs" })]}
        sharingByLabel={new Map([["team-docs", { memberCount: 2, liveInviteCount: 0, totalInviteCount: 0 }]])}
        onManageAccess={onManageAccess}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Manage access" }));
    expect(onManageAccess).toHaveBeenCalledWith(
      expect.objectContaining({ folderName: "team-docs" }),
    );
  });

  // Nothing to manage on a private drive; the menu still offers Share drive.
  it("stays hidden on a drive nobody has joined", () => {
    render(
      <FolderList
        rows={[localRow({ id: "team-docs", folderName: "team-docs" })]}
        sharingByLabel={new Map([["team-docs", { memberCount: 0, liveInviteCount: 0, totalInviteCount: 0 }]])}
        onManageAccess={vi.fn()}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "Manage access" }),
    ).not.toBeInTheDocument();
  });

  // Drive-level Manage access is for a drive shared as a whole. The counts
  // are whole-drive only (Rust leaves folder invites and folder holders
  // out), so a drive where only folders are shared reads as zero here, and
  // each shared folder carries its own Manage access instead.
  it("stays hidden on a drive where only folders are shared", () => {
    render(
      <FolderList
        rows={[localRow({ id: "team-docs", folderName: "team-docs" })]}
        sharingByLabel={new Map([["team-docs", { memberCount: 0, liveInviteCount: 0, totalInviteCount: 0 }]])}
        onManageAccess={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: "Manage access" })).not.toBeInTheDocument();
  });

  // A whole-drive invite nobody has accepted yet still makes it shared.
  it("offers it on a drive with only a whole-drive invite out", () => {
    render(
      <FolderList
        rows={[localRow({ id: "team-docs", folderName: "team-docs" })]}
        sharingByLabel={new Map([["team-docs", { memberCount: 0, liveInviteCount: 1, totalInviteCount: 1 }]])}
        onManageAccess={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "Manage access" })).toBeInTheDocument();
  });

  // Managing access is the owner's, and a member drive's owner is elsewhere.
  it("stays hidden on a drive owned by someone else", () => {
    render(
      <FolderList
        rows={[localRow({ id: "team-docs", folderName: "team-docs", ownerSs58: OWNER })]}
        sharingByLabel={new Map([["team-docs", { memberCount: 5, liveInviteCount: 0, totalInviteCount: 0 }]])}
        onManageAccess={vi.fn()}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "Manage access" }),
    ).not.toBeInTheDocument();
  });

  // Opening the sharing surface is not opening the drive.
  it("does not open the row", () => {
    const onOpenRow = vi.fn();
    render(
      <FolderList
        rows={[localRow({ id: "team-docs", folderName: "team-docs" })]}
        sharingByLabel={new Map([["team-docs", { memberCount: 1, liveInviteCount: 0, totalInviteCount: 0 }]])}
        onManageAccess={vi.fn()}
        onOpenRow={onOpenRow}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Manage access" }));
    expect(onOpenRow).not.toHaveBeenCalled();
  });
});

// The Shared Drives page frames and pages its one list itself, so it asks
// for the rows alone.
describe("bare rows", () => {
  const rows = Array.from({ length: 10 }, (_, i) =>
    localRow({ id: `d${i}`, folderName: `Drive ${String(i).padStart(2, "0")}` }),
  );

  it("draws every row it is given, with no card heading and no pager", () => {
    render(<FolderList bare label="Your Folders" rows={rows} />);
    expect(screen.getByText("Drive 00")).toBeInTheDocument();
    expect(screen.getByText("Drive 09")).toBeInTheDocument();
    expect(screen.queryByText("Your Folders")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "2" })).not.toBeInTheDocument();
  });

  it("still pages inside its own card when not bare", () => {
    render(<FolderList label="Your Folders" rows={rows} />);
    expect(screen.getByText("Your Folders")).toBeInTheDocument();
    expect(screen.queryByText("Drive 09")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "2" })).toBeInTheDocument();
  });
});

// The Drive page lists ten drives a page, with no pager while ten or fewer
// fit, and follows the list when drives go away.
describe("ten drives a page", () => {
  const drives = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      localRow({ id: `d${i}`, folderName: `Drive ${String(i).padStart(2, "0")}` }),
    );

  it("shows ten drives with no pager", () => {
    render(<FolderList rows={drives(10)} pageSize={10} />);
    expect(screen.getByText("Drive 00")).toBeInTheDocument();
    expect(screen.getByText("Drive 09")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "2" })).not.toBeInTheDocument();
  });

  it("pages the eleventh drive onto page two", () => {
    render(<FolderList rows={drives(11)} pageSize={10} />);
    expect(screen.getByText("Drive 09")).toBeInTheDocument();
    expect(screen.queryByText("Drive 10")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "2" }));
    expect(screen.getByText("Drive 10")).toBeInTheDocument();
    expect(screen.queryByText("Drive 00")).not.toBeInTheDocument();
  });

  // Removing the last drive on the last page clamps the list to page one,
  // and a drive added afterwards does not jump it back to page two.
  it("stays on the page it fell back to when drives go away", () => {
    const { rerender } = render(<FolderList rows={drives(11)} pageSize={10} />);
    fireEvent.click(screen.getByRole("button", { name: "2" }));
    expect(screen.getByText("Drive 10")).toBeInTheDocument();

    rerender(<FolderList rows={drives(10)} pageSize={10} />);
    expect(screen.getByText("Drive 00")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "2" })).not.toBeInTheDocument();

    rerender(<FolderList rows={drives(11)} pageSize={10} />);
    expect(screen.getByText("Drive 00")).toBeInTheDocument();
    expect(screen.queryByText("Drive 10")).not.toBeInTheDocument();
  });

  it("keeps its page while the list reloads", () => {
    const { rerender } = render(<FolderList rows={drives(11)} pageSize={10} />);
    fireEvent.click(screen.getByRole("button", { name: "2" }));
    rerender(<FolderList rows={[]} isLoading pageSize={10} />);
    rerender(<FolderList rows={drives(11)} pageSize={10} />);
    expect(screen.getByText("Drive 10")).toBeInTheDocument();
  });
});
