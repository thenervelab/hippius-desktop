// The Manage access panel: one scrolling list grouped as People, Pending
// invites and Links, from one Rust fold (`list_access_panel`). Covers the
// header for an owner and for someone the drive is shared with, the groups
// and their counts, the empty and loading states, pessimistic changes on
// every row kind, locked links, the Share dialog hand-off, and Leave; and, for
// a big drive, rows that cut long words short beside a fixed role slot, the
// jump bar, six people, three invitations and up to ten links in full (with
// their link fields) before "Show all", and the full view's search, chips,
// windowed list and actions.

import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, configure, render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

import ShareDrivePanel from "../ShareDrivePanel";
import {
  driveInvitesVersionAtom,
  shareDialogAtom,
  shareDialogTabAtom,
  shareDriveModalAtom,
  type ShareDriveModalTarget,
} from "@/app/lib/global-atoms/sharesAtoms";
import type {
  AccessPanel,
  AccessPanelHolder,
  AccessPanelLink,
  AccessPanelMember,
  DriveMembershipInfo,
} from "@/app/lib/tauri/sharedDrives";

configure({ asyncUtilTimeout: 3000 });

// jsdom has no matchMedia; the panel runs in its inline shape unless a test
// asks for the narrow one, where the panel is itself a dialog.
const viewport = vi.hoisted(() => ({ wide: true }));
vi.mock("@/app/lib/hooks", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app/lib/hooks")>();
  return {
    ...actual,
    useBreakpoint: () => ({
      breakpoint: viewport.wide ? "xl" : "sm",
      isMobile: !viewport.wide,
      isTablet: false,
      isLaptop: false,
      isDesktop: viewport.wide,
      isLargeDesktop: false,
    }),
  };
});

// The overflow menus are Radix dropdowns that do not open under jsdom's
// pointer emulation; their items render as plain buttons so what each item
// DOES is exercised for real. The trigger renders too, so focus can return
// to it after a row's question is put away.
vi.mock("@/components/ui/alt-table/TableActionMenu", () => ({
  __esModule: true,
  default: ({
    items,
    children,
  }: {
    items: { itemTitle: React.ReactNode; onItemClick?: () => void }[];
    children?: React.ReactNode;
  }) => (
    <div>
      {children}
      {items.map((item, i) => (
        <button key={i} type="button" onClick={() => item.onItemClick?.()}>
          {item.itemTitle}
        </button>
      ))}
    </div>
  ),
}));

const flags = vi.hoisted(() => ({ sharedDrives: true }));
vi.mock("@/app/lib/featureFlags", () => ({
  get SHARED_DRIVES_ENABLED() {
    return flags.sharedDrives;
  },
  FOLDER_ROLES_ENABLED: true,
}));

// `canShareDrives` is Rust's answer; `undefined` here stands for the
// overview still loading.
const sharing = vi.hoisted(() => ({ can: true as boolean | undefined }));
vi.mock("@/app/lib/hooks/api/useStorageOverview", () => ({
  STORAGE_OVERVIEW_QUERY_KEY: "storage-overview",
  useStorageOverview: () =>
    sharing.can === undefined
      ? { data: undefined, isError: false }
      : { data: { source: "subscription", plan: { name: "Plus" }, canShareDrives: sharing.can }, isError: false },
}));

const unlockMock = vi.hoisted(() => vi.fn());
vi.mock("@/app/lib/hooks/useUnlockFlow", () => ({
  useUnlockFlow: () => ({ unlock: unlockMock, busy: false, isOAuth: true }),
}));

const memberships = vi.hoisted(() => ({ list: [] as DriveMembershipInfo[] }));
vi.mock("@/app/lib/hooks/useSharedDriveRoles", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app/lib/hooks/useSharedDriveRoles")>();
  return { ...actual, useSharedDriveMemberships: () => memberships.list };
});

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

vi.mock("next/dynamic", () => ({
  default: () => {
    const Stub = () => <span data-testid="avatar" />;
    return Stub;
  },
}));
const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const listAccessPanelMock = vi.fn();
const changeRoleMock = vi.fn();
const removeMock = vi.fn();
const revokeMock = vi.fn();
const approveMock = vi.fn();
const replaceFoldersMock = vi.fn();
const leaveMock = vi.fn();
const leaveByIdentityMock = vi.fn();
const nudgeMock = vi.fn();
const replaceInviteMock = vi.fn();
vi.mock("@/app/lib/tauri/sharedDrives", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/app/lib/tauri/sharedDrives")>();
  return {
    ...original,
    listAccessPanel: (...a: unknown[]) => listAccessPanelMock(...a),
    changeDriveMemberRole: (...a: unknown[]) => changeRoleMock(...a),
    removeDriveMember: (...a: unknown[]) => removeMock(...a),
    revokeDriveInvite: (...a: unknown[]) => revokeMock(...a),
    replaceDriveInvite: (...a: unknown[]) => replaceInviteMock(...a),
    approveEmailInvite: (...a: unknown[]) => approveMock(...a),
    replaceFolderGrants: (...a: unknown[]) => replaceFoldersMock(...a),
    leaveSharedDrive: (...a: unknown[]) => leaveMock(...a),
    leaveSharedDriveByIdentity: (...a: unknown[]) => leaveByIdentityMock(...a),
    nudgeInviteAutoSeal: (...a: unknown[]) => Promise.resolve(nudgeMock(...a)),
    listMyDriveMemberships: vi.fn().mockResolvedValue([]),
  };
});

const ME = "5MeAaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const OWNER = "5OwnerBbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const ANN = "5AnnCccccccccccccccccccccccccccccccccccccccccccccc";
const BO = "5BoDddddddddddddddddddddddddddddddddddddddddddddd";

const DAY = 86_400;

function member(over: Partial<AccessPanelMember> = {}): AccessPanelMember {
  return { memberSs58: ANN, role: "writer", memberName: "Ann", isYou: false, createdAt: "2026-08-20T12:00:00Z", ...over };
}

function holder(over: Partial<AccessPanelHolder> = {}): AccessPanelHolder {
  return {
    memberSs58: BO,
    memberName: "Bo",
    isYou: false,
    role: "reader",
    pathPrefix: "Clients/ACME",
    folders: ["Clients/ACME", "Work"],
    ...over,
  };
}

function link(over: Partial<AccessPanelLink> = {}): AccessPanelLink {
  return {
    inviteId: "l1",
    role: "writer",
    mintedBy: ME,
    mintedByYou: true,
    useCount: 12,
    maxUses: 50,
    singleUse: false,
    usagePercent: 24,
    status: "active",
    expiresAt: "2026-09-29T12:00:00Z",
    neverExpires: false,
    expiresInSecs: 5 * DAY,
    inviteUrl: "https://console.hippius.com/invite/tok_abcdefgh#k=SECRETKEY",
    linkAvailable: true,
    ...over,
  };
}

function panel(over: Partial<AccessPanel> = {}): AccessPanel {
  return {
    ownerSs58: ME,
    ownerIsYou: true,
    yourRole: "owner",
    canManage: true,
    members: [],
    folderHolders: [],
    pendingInvites: [],
    links: [],
    inactiveLinks: [],
    linksLocked: false,
    driveMemberCount: 0,
    ...over,
  };
}

const full = () =>
  panel({
    members: [member()],
    folderHolders: [holder()],
    pendingInvites: [
      {
        inviteId: "p1",
        role: "reader",
        mintedBy: ME,
        expiresAt: "2026-10-01T00:00:00Z",
        maxUses: 1,
        useCount: 0,
        revoked: false,
        valid: true,
        createdAt: "t",
        recipientEmail: "mia@example.com",
        emailStatus: "awaiting_seal",
        requesterSs58: "5EPCUjPxiHAcNooYipQFWr9NmmXJKpNG5RhcntXwbtUySrgH",
        requesterKeyFingerprint: "1a2b 3c4d 5e6f 7a8b",
        sealState: "joins-automatically",
        approval: { approvable: true, needsAcknowledgement: false, stage: "Opened · they join while the app is open" },
        expiresInSecs: 7 * DAY - 5,
      },
    ],
    links: [link()],
    driveMemberCount: 1,
  });

function renderPanel(target: ShareDriveModalTarget | null = { label: "team-docs", folderName: "team-docs" }) {
  const store = createStore();
  store.set(shareDriveModalAtom, target);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Provider store={store}>{(<ShareDrivePanel />) as ReactNode}</Provider>
    </QueryClientProvider>,
  );
  return store;
}

/** Answers a pending invite's in-row question with "Cancel invite". */
function confirmCancelInvite() {
  fireEvent.click(within(screen.getByRole("group", { name: "Cancel this invite?" })).getByRole("button", { name: "Cancel invite" }));
}

/** A loaded group's section; throws until it is on screen, for `waitFor`. */
function group(name: RegExp): HTMLElement {
  const section = screen.getByRole("heading", { name }).closest("section");
  if (!section) throw new Error("group not loaded yet");
  return section as HTMLElement;
}

beforeEach(() => {
  vi.clearAllMocks();
  viewport.wide = true;
  flags.sharedDrives = true;
  memberships.list = [];
  sharing.can = true;
  listAccessPanelMock.mockResolvedValue(full());
});

const UPGRADE_TITLE = "Sharing is available on Plus, Max and Scale plans.";

// Sharing is on Plus, Max and Scale; Free and Starter see an upgrade card in
// place of every control that adds people, and keep everything that removes.
describe("a plan without sharing (Free, Starter)", () => {
  beforeEach(() => {
    sharing.can = false;
  });

  it("shows the upgrade card and no Invite, New link or Share", async () => {
    renderPanel();
    await screen.findAllByText("Ann");
    expect(screen.getByText(UPGRADE_TITLE)).toBeInTheDocument();
    for (const name of ["Invite", "New link", "Share"]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
  });

  it("still lists everyone and every link, and removes and revokes", async () => {
    removeMock.mockResolvedValue(undefined);
    revokeMock.mockResolvedValue(undefined);
    renderPanel();
    await screen.findByText("Bo");
    expect(screen.getByText("mia@example.com")).toBeInTheDocument();
    const links = within(await waitFor(() => group(/^Links/)));
    fireEvent.click(links.getByRole("button", { name: "Revoke" }));
    fireEvent.click(within(screen.getByRole("group", { name: "Revoke this link?" })).getByRole("button", { name: "Revoke" }));
    await waitFor(() => expect(revokeMock).toHaveBeenCalledWith("team-docs", "l1", undefined));
    fireEvent.click(screen.getByRole("button", { name: "Remove access" }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
    await waitFor(() => expect(removeMock).toHaveBeenCalledWith("team-docs", BO, undefined));
  });

  it("offers Cancel on a waiting invitation, but not Approve or Change folders", async () => {
    revokeMock.mockResolvedValue(undefined);
    renderPanel();
    await screen.findByText("mia@example.com");
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Change folders" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel invite to mia@example.com" }));
    confirmCancelInvite();
    await waitFor(() => expect(revokeMock).toHaveBeenCalledWith("team-docs", "p1", undefined));
  });

  it("puts the card in place of the empty state's Share button", async () => {
    listAccessPanelMock.mockResolvedValue(panel());
    renderPanel();
    expect(await screen.findByText(UPGRADE_TITLE)).toBeInTheDocument();
    expect(screen.queryByText("Only you have access")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Share" })).not.toBeInTheDocument();
  });

  it("takes them to the Drive plans and closes the panel", async () => {
    const store = renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Upgrade plan" }));
    expect(push).toHaveBeenCalledWith("/billing");
    expect(store.get(shareDriveModalAtom)).toBeNull();
  });

  // The plan asked about is this account's; somebody else's drive is not
  // this account's to share, so there is nothing to upgrade for.
  it("shows no card on a drive shared with you", async () => {
    listAccessPanelMock.mockResolvedValue(
      panel({ ownerSs58: OWNER, ownerIsYou: false, yourRole: "writer", canManage: false, members: [member()] }),
    );
    renderPanel();
    await screen.findByText("Ann");
    expect(screen.queryByText(UPGRADE_TITLE)).not.toBeInTheDocument();
  });
});

describe("while the plan is loading", () => {
  it("shows neither the add-people controls nor the upgrade card", async () => {
    sharing.can = undefined;
    renderPanel();
    await screen.findAllByText("Ann");
    expect(screen.queryByText(UPGRADE_TITLE)).not.toBeInTheDocument();
    for (const name of ["Invite", "New link", "Share", "Approve"]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
  });

  it("shows a skeleton, not the empty state's Share button, when only the owner has access", async () => {
    sharing.can = undefined;
    listAccessPanelMock.mockResolvedValue(panel());
    renderPanel();
    expect(await screen.findByRole("status", { name: "Loading sharing options" })).toBeInTheDocument();
    expect(screen.queryByText(UPGRADE_TITLE)).not.toBeInTheDocument();
  });
});

describe("a 403 not-entitled from the server", () => {
  it("turns into the upgrade card, not a row error", async () => {
    approveMock.mockRejectedValue({ kind: "NotReady", subkind: "SHARED_DRIVES_NOT_ENTITLED", message: "x" });
    renderPanel();
    const pending = within(await waitFor(() => group(/^Pending invites/)));
    fireEvent.click(pending.getByRole("button", { name: "Approve" }));
    expect(await screen.findByText(UPGRADE_TITLE)).toBeInTheDocument();
    expect(screen.queryByText(/Couldn't change access/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Invite" })).not.toBeInTheDocument();
    expect(screen.getByText("mia@example.com")).toBeInTheDocument();
  });
});

describe("gating", () => {
  it("renders nothing while the flag is off, even with a target", () => {
    flags.sharedDrives = false;
    renderPanel();
    expect(screen.queryByText("team-docs")).not.toBeInTheDocument();
  });

  it("renders nothing with no target", () => {
    renderPanel(null);
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
  });
});

describe("an owner's drive", () => {
  it("asks Rust once for the drive, with no folder and no wire identity", async () => {
    renderPanel();
    await screen.findByText("Ann");
    expect(listAccessPanelMock).toHaveBeenCalledWith("team-docs", null, undefined);
  });

  it("shows skeleton rows while loading, never a spinner", () => {
    listAccessPanelMock.mockReturnValue(new Promise(() => {}));
    renderPanel();
    const loading = screen.getByRole("status", { name: "Loading access" });
    // Links load shaped like the real row: two lines, a usage bar and the link field.
    const linkRows = within(loading).getAllByTestId("link-skeleton-row");
    expect(linkRows).toHaveLength(2);
    expect(linkRows[0].querySelector(".rounded-full[style*='height: 4px']")).not.toBeNull();
    expect(linkRows[0].querySelector("[style*='height: 34px']")).not.toBeNull();
  });

  it("says whose drive it is and the plan it is on", async () => {
    renderPanel();
    expect(await screen.findByText("Your drive · Plus plan")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "team-docs" })).toBeInTheDocument();
  });

  it("groups people, pending invites and links, with counts", async () => {
    renderPanel();
    await screen.findByText("Ann");
    expect(screen.getByRole("heading", { name: "People 3" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Pending invites 1" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Links 1 active" })).toBeInTheDocument();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
  });

  it("lists a folder holder with the people, tagged with their folder", async () => {
    renderPanel();
    const people = within(await waitFor(() => group(/^People/)));
    expect(people.getByText("Bo")).toBeInTheDocument();
    expect(people.getByText("Clients/ACME +1")).toBeInTheDocument();
    expect(people.getByText("Viewer")).toBeInTheDocument();
    expect(people.getByRole("button", { name: "Change folders" })).toBeInTheDocument();
    // A member's second line is their email, else when they joined.
    expect(people.getByText("Joined Aug 20, 2026")).toBeInTheDocument();
  });

  it("draws a link in full: role, maker, usage, expiry, a bar, then the link field, key hidden", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    renderPanel();
    const links = within(await waitFor(() => group(/^Links/)));
    expect(links.getByText("Editor link")).toBeInTheDocument();
    // "by" stays whole; the maker after it is a middle-shortened line.
    expect(links.getByText(/·\s*by/)).toBeInTheDocument();
    expect(links.getByText("You").closest("[data-middle-truncate]")).not.toBeNull();
    expect(links.getByText("12 of 50 used · Expires in 5 days")).toHaveClass("truncate");
    const bar = links.getByRole("progressbar");
    expect(bar).toHaveAttribute("aria-valuenow", "24");
    expect(bar).toHaveClass("h-1");
    // The field sits under the bar and cuts a long address short; never the key.
    const address = links.getByText(/^console\.hippius\.com\/invite\/tok_abcd/);
    expect(address).toHaveClass("truncate");
    expect(bar.compareDocumentPosition(address) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(links.queryByText(/SECRETKEY/)).not.toBeInTheDocument();
    // No separate copy icon beside the menu.
    expect(links.queryByRole("button", { name: "Copy link" })).not.toBeInTheDocument();
    // Copy takes the whole link, key included, and says so without quoting it.
    fireEvent.click(links.getByRole("button", { name: "Copy invite link" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(link().inviteUrl));
    expect(await links.findByRole("button", { name: "Copied" })).toBeInTheDocument();
    expect(toast.success).toHaveBeenCalledWith("Invite link copied");
  });

  it("says whether a single-use link was used, with no bar", async () => {
    listAccessPanelMock.mockResolvedValue(
      panel({ links: [link({ singleUse: true, maxUses: 1, useCount: 0, usagePercent: 0, role: "manager" })] }),
    );
    renderPanel();
    expect(await screen.findByText("Single use, not used yet · Expires in 5 days")).toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });

  it("folds ended links into one line until opened", async () => {
    listAccessPanelMock.mockResolvedValue(
      panel({
        links: [link()],
        inactiveLinks: [
          link({ inviteId: "x1", status: "revoked", inviteUrl: undefined, linkAvailable: false }),
          link({ inviteId: "x2", status: "expired", inviteUrl: undefined, linkAvailable: false }),
        ],
      }),
    );
    renderPanel();
    const line = await screen.findByRole("button", { name: /2 expired or revoked links/ });
    expect(screen.queryByText(/^Revoked/)).not.toBeInTheDocument();
    fireEvent.click(line);
    expect(screen.getByText(/^Revoked ·/)).toBeInTheDocument();
    expect(screen.getByText(/^Expired ·/)).toBeInTheDocument();
  });

  it("shows the empty state when only the owner has access, and it opens the Share dialog", async () => {
    listAccessPanelMock.mockResolvedValue(panel());
    const store = renderPanel();
    expect(await screen.findByText("Only you have access")).toBeInTheDocument();
    expect(
      screen.getByText("Invite people by email or create a link to share this drive."),
    ).toBeInTheDocument();
    fireEvent.click(within(screen.getByText("Only you have access").parentElement!).getByRole("button", { name: "Share" }));
    const opened = store.get(shareDialogAtom);
    expect(opened).toEqual({ label: "team-docs", folderName: "team-docs", ownerSs58: undefined, folderHash: undefined });
    expect(opened && "pathPrefix" in opened).toBe(false);
    expect(store.get(shareDriveModalAtom)).toBeNull();
  });

  it("opens the Share dialog on By email from Invite and on By link from New link", async () => {
    const cases: Array<[string, "email" | "link", "email" | "link"]> = [
      ["Invite", "link", "email"],
      ["New link", "email", "link"],
      // The footer's Share keeps whichever tab was used last.
      ["Share", "link", "link"],
    ];
    for (const [name, before, after] of cases) {
      const store = renderPanel();
      store.set(shareDialogTabAtom, before);
      await screen.findAllByText("Ann");
      fireEvent.click(screen.getAllByRole("button", { name }).at(-1)!);
      expect(store.get(shareDialogAtom)).toMatchObject({ label: "team-docs" });
      expect(store.get(shareDialogTabAtom)).toBe(after);
      document.body.innerHTML = "";
    }
  });

  it("keeps the last tab when the empty state's Share opens the dialog", async () => {
    listAccessPanelMock.mockResolvedValue(panel());
    const store = renderPanel();
    store.set(shareDialogTabAtom, "link");
    fireEvent.click(
      within((await screen.findByText("Only you have access")).parentElement!).getByRole("button", { name: "Share" }),
    );
    expect(store.get(shareDialogAtom)).not.toBeNull();
    expect(store.get(shareDialogTabAtom)).toBe("link");
  });

  it("offers Invite, New link and Share, which all open the whole-drive Share dialog", async () => {
    for (const name of ["Invite", "New link", "Share"]) {
      const store = renderPanel();
      await screen.findAllByText("Ann");
      fireEvent.click(screen.getAllByRole("button", { name }).at(-1)!);
      expect(store.get(shareDialogAtom)).toMatchObject({ label: "team-docs" });
      expect(store.get(shareDriveModalAtom)).toBeNull();
      document.body.innerHTML = "";
    }
  });

  it("says changes apply right away in the footer", async () => {
    renderPanel();
    expect(await screen.findByText("Changes apply right away.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Leave/ })).not.toBeInTheDocument();
  });

  it("reads the list again when the Share dialog makes something", async () => {
    const store = renderPanel();
    await screen.findByText("Ann");
    act(() => store.set(driveInvitesVersionAtom, (n) => n + 1));
    await waitFor(() => expect(listAccessPanelMock).toHaveBeenCalledTimes(2));
  });

  it("says a server without shared drives is not ready", async () => {
    listAccessPanelMock.mockRejectedValue({ kind: "NotReady", subkind: "SHARED_DRIVES_UNAVAILABLE", message: "off" });
    renderPanel();
    expect(await screen.findByText("Shared drives aren't available on your server yet.")).toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("offers Try again after a failed load", async () => {
    listAccessPanelMock.mockRejectedValueOnce({ kind: "Hcfs", message: "boom" });
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Ann")).toBeInTheDocument();
  });
});

describe("changes are pessimistic", () => {
  it("changes a role through the row's select, saying Saving until Rust answers", async () => {
    let finish: () => void = () => {};
    changeRoleMock.mockReturnValue(new Promise<void>((r) => (finish = r)));
    renderPanel();
    await screen.findByText("Ann");
    fireEvent.click(screen.getByLabelText("Role for Ann"));
    fireEvent.click(screen.getAllByText("Manager").at(-1)!);
    await waitFor(() => expect(changeRoleMock).toHaveBeenCalledWith("team-docs", ANN, "manager", undefined));
    expect(screen.getByText("Saving…")).toBeInTheDocument();
    listAccessPanelMock.mockResolvedValue(panel({ members: [member({ role: "manager" })] }));
    finish();
    await waitFor(() => expect(screen.getByLabelText("Role for Ann")).toHaveTextContent("Manager"));
    expect(screen.queryByText("Saving…")).not.toBeInTheDocument();
  });

  it("leaves a refused change as it was and says why on the row", async () => {
    removeMock.mockRejectedValue({ kind: "Validation", message: "Not allowed." });
    renderPanel();
    await screen.findByText("Bo");
    fireEvent.click(screen.getByRole("button", { name: "Remove access" }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
    expect(await screen.findByText("Couldn't change access for Bo. Not allowed.")).toBeInTheDocument();
    expect(screen.getByText("Bo")).toBeInTheDocument();
  });

  it("revokes a link only after asking, saying Revoking meanwhile", async () => {
    let finish: () => void = () => {};
    revokeMock.mockReturnValue(new Promise<void>((r) => (finish = r)));
    renderPanel();
    const links = within(await waitFor(() => group(/^Links/)));
    fireEvent.click(links.getByRole("button", { name: "Revoke" }));
    expect(revokeMock).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("group", { name: "Revoke this link?" })).getByRole("button", { name: "Revoke" }));
    await waitFor(() => expect(revokeMock).toHaveBeenCalledWith("team-docs", "l1", undefined));
    expect(await screen.findByText("Revoking…")).toBeInTheDocument();
    listAccessPanelMock.mockResolvedValue(panel({ members: [member()] }));
    finish();
    await waitFor(() => expect(screen.queryByText("Editor link")).not.toBeInTheDocument());
  });

  it("asks the background delivery to look again when the panel opens", async () => {
    renderPanel();
    await waitFor(() => group(/^Pending invites/));
    expect(nudgeMock).toHaveBeenCalledTimes(1);
  });

  it("offers Approve only on an invitation that needs it, with its stage as a pill", async () => {
    approveMock.mockResolvedValue({ status: "sealed" });
    renderPanel();
    const pending = within(await waitFor(() => group(/^Pending invites/)));
    expect(pending.getByText("Opened")).toHaveAttribute(
      "title",
      "They join while the app is open. Approve if they are still waiting.",
    );
    expect(pending.getByText("Viewer · 7 days left")).toBeInTheDocument();
    fireEvent.click(pending.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(approveMock).toHaveBeenCalledWith("team-docs", "p1", undefined, {
        requesterSs58: "5EPCUjPxiHAcNooYipQFWr9NmmXJKpNG5RhcntXwbtUySrgH",
        fingerprint: "1a2b 3c4d 5e6f 7a8b",
        approveAnyway: false,
      }),);
  });

  it("never says an invitation that needs approval joins on its own", async () => {
    listAccessPanelMock.mockResolvedValue(
      panel({
        pendingInvites: [
          {
            ...full().pendingInvites[0],
            sealState: "needs-approval",
            approval: { approvable: true, needsAcknowledgement: false, stage: "Opened · needs your approval" },
          },
        ],
      }),
    );
    renderPanel();
    const pending = within(await waitFor(() => group(/^Pending invites/)));
    expect(pending.getByText("Opened")).toHaveAttribute("title", "Opened · needs your approval");
  });

  it("cancels an invitation", async () => {
    revokeMock.mockResolvedValue(undefined);
    renderPanel();
    await screen.findByText("mia@example.com");
    fireEvent.click(screen.getByRole("button", { name: "Cancel invite to mia@example.com" }));
    confirmCancelInvite();
    await waitFor(() => expect(revokeMock).toHaveBeenCalledWith("team-docs", "p1", undefined));
  });

  it("changes a holder's folders and reads the list again", async () => {
    replaceFoldersMock.mockResolvedValue({ memberSs58: BO, pathPrefixes: ["Clients/ACME"], roles: ["reader"] });
    renderPanel();
    await screen.findByText("Bo");
    fireEvent.click(screen.getByRole("button", { name: "Change folders" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Work" }));
    fireEvent.click(screen.getByRole("button", { name: "Save folders" }));
    await waitFor(() =>
      expect(replaceFoldersMock).toHaveBeenCalledWith("team-docs", BO, ["Clients/ACME"], {
        role: undefined,
        target: undefined,
      }),
    );
    await waitFor(() => expect(listAccessPanelMock).toHaveBeenCalledTimes(2));
  });
});

describe("locked links", () => {
  it("says so and offers the unlock flow from the row's blurred field", async () => {
    listAccessPanelMock.mockResolvedValue(panel({ links: [link({ inviteUrl: undefined })], linksLocked: true }));
    renderPanel();
    expect(
      await screen.findByText("Links are locked. Enter your unlock password to show and copy them."),
    ).toBeInTheDocument();
    const links = within(group(/^Links/));
    expect(links.getByRole("status", { name: "Link locked" })).toBeInTheDocument();
    expect(links.queryByRole("button", { name: "Copy invite link" })).not.toBeInTheDocument();
    fireEvent.click(links.getByRole("button", { name: "Unlock" }));
    expect(unlockMock).toHaveBeenCalled();
  });

  it("marks a link whose sealed copy did not open, with nothing to unlock", async () => {
    listAccessPanelMock.mockResolvedValue(panel({ links: [link({ inviteUrl: undefined })], linksLocked: false }));
    renderPanel();
    const links = within(await waitFor(() => group(/^Links/)));
    expect(links.getByRole("status", { name: "Link locked" })).toBeInTheDocument();
    expect(links.getByTitle("Could not rebuild this invite link")).toBeInTheDocument();
    expect(links.queryByRole("button", { name: "Unlock" })).not.toBeInTheDocument();
  });

  it("offers Unlock on the blurred field in the main view and the Links full view", async () => {
    listAccessPanelMock.mockResolvedValue(bigPanel(BIG, {}, { locked: true }));
    renderPanel();
    const links = within(await waitFor(() => group(/^Links/)));
    expect(links.getAllByRole("status", { name: "Link locked" })).toHaveLength(10);
    expect(links.getAllByRole("button", { name: "Unlock" })).toHaveLength(10);
    fireEvent.click(links.getByRole("button", { name: "Show all 45 links" }));
    const list = within(fullList("Links"));
    expect(list.getAllByRole("status", { name: "Link locked" }).length).toBeGreaterThan(0);
    fireEvent.click(list.getAllByRole("button", { name: "Unlock" })[0]);
    expect(unlockMock).toHaveBeenCalled();
  });
});

describe("a folder", () => {
  const target = { label: "team-docs", folderName: "team-docs", pathPrefix: "Clients/ACME" };

  it("asks about exactly the folder and names the drive it is in", async () => {
    renderPanel(target);
    expect(await screen.findByText("Folder in team-docs")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Clients/ACME" })).toBeInTheDocument();
    expect(listAccessPanelMock).toHaveBeenCalledWith("team-docs", "Clients/ACME", undefined);
  });

  it("says whole-drive members have the whole drive, and how to change a holder's access", async () => {
    renderPanel(target);
    expect(await screen.findByText("Has the whole drive")).toBeInTheDocument();
    expect(
      screen.getByText("To change someone’s access to this folder, remove them and invite them again."),
    ).toBeInTheDocument();
  });

  it("shares the folder, never the drive", async () => {
    const store = renderPanel(target);
    await screen.findByText("Ann");
    fireEvent.click(screen.getByRole("button", { name: "New link" }));
    expect(store.get(shareDialogAtom)).toMatchObject({ label: "team-docs", pathPrefix: "Clients/ACME" });
  });
});

describe("a drive shared with you", () => {
  const sharedWithMe = (role: string) =>
    panel({
      ownerSs58: OWNER,
      ownerIsYou: false,
      yourRole: role,
      canManage: false,
      members: [member({ memberSs58: ME, memberName: "Me", role, isYou: true }), member()],
    });

  beforeEach(() => {
    memberships.list = [
      {
        ownerSs58: OWNER,
        ownerName: "Olive",
        folderHash: "abc123",
        displayLabel: "team-docs",
        role: "writer",
        createdAt: "t",
        syncedLocally: true,
        localLabel: "team-docs",
        frozen: true,
        frozenUntil: null,
      },
    ];
  });

  it("names the owner and your role, and shows everyone read only", async () => {
    listAccessPanelMock.mockResolvedValue(sharedWithMe("writer"));
    renderPanel();
    expect(await screen.findByText("Shared with you by Olive · you are an Editor")).toBeInTheDocument();
    expect(screen.queryByLabelText("Role for Ann")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /^Links/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Invite" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Share" })).not.toBeInTheDocument();
  });

  it("says when the drive is frozen", async () => {
    listAccessPanelMock.mockResolvedValue(sharedWithMe("writer"));
    renderPanel();
    expect(await screen.findByText("This drive is frozen. Files can be opened but not changed.")).toBeInTheDocument();
  });

  // A whole-drive Manager manages the drive for its owner: role menus with
  // Manager, Remove, the links and invitations, and the add-people buttons,
  // every call naming the owner. The owner's plan decides, so this account's
  // plan never puts an upgrade card here.
  it("gives a Manager the full controls, through the owner", async () => {
    sharing.can = false;
    memberships.list = [{ ...memberships.list[0], role: "manager", frozen: false }];
    changeRoleMock.mockResolvedValue(undefined);
    listAccessPanelMock.mockResolvedValue({
      ...full(),
      ownerSs58: OWNER,
      ownerIsYou: false,
      yourRole: "manager",
      canManage: true,
      members: [member({ memberSs58: ME, memberName: "Me", role: "manager", isYou: true }), member()],
    });
    renderPanel({ label: "team-docs", folderName: "team-docs", ownerSs58: OWNER, folderHash: "abc123" });
    expect(await screen.findByText("Shared with you by Olive · you are a Manager")).toBeInTheDocument();
    expect(screen.queryByText(UPGRADE_TITLE)).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Invite" }).length).toBeGreaterThan(0);
    expect(screen.getByRole("heading", { name: /^Links/ })).toBeInTheDocument();
    expect(screen.queryByLabelText("Role for Me")).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Role for Ann"));
    fireEvent.click(screen.getAllByText("Manager").at(-1)!);
    await waitFor(() =>
      expect(changeRoleMock).toHaveBeenCalledWith("team-docs", ANN, "manager", { ownerSs58: OWNER, folderHash: "abc123" }),
    );
    // A Manager can still leave; they are a member like anyone else.
    expect(screen.getByRole("button", { name: "Leave drive" })).toBeInTheDocument();
  });

  it("gives anyone but the owner the read-only list and Leave, never Share", async () => {
    listAccessPanelMock.mockResolvedValue(sharedWithMe("reader"));
    renderPanel();
    expect(await screen.findByText("Shared with you by Olive · you are a Viewer")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Leave drive" })).toBeInTheDocument();
    expect(screen.queryByText("Changes apply right away.")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /^Pending invites/ })).not.toBeInTheDocument();
  });

  it("leaves only after the confirmation, removing the synced drive too", async () => {
    listAccessPanelMock.mockResolvedValue(sharedWithMe("reader"));
    leaveMock.mockResolvedValue(undefined);
    const store = renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Leave drive" }));
    expect(leaveMock).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("group", { name: /^Leave/ })).getByRole("button", { name: "Leave drive" }));
    await waitFor(() => expect(leaveMock).toHaveBeenCalledWith("team-docs"));
    await waitFor(() => expect(store.get(shareDriveModalAtom)).toBeNull());
  });
});

const LONG_NAME = "Srinivasa Ramanujan Aiyangar Venkataraghavan";

/** How many of each a big drive's panel lists. */
interface DriveSize {
  members: number;
  holders: number;
  pending: number;
  links: number;
  ended: number;
}
/** 60 people (54 with the whole drive, 6 with folders), 6 invitations, 45 links, 15 ended. */
const BIG: DriveSize = { members: 54, holders: 6, pending: 6, links: 45, ended: 15 };
/** 100 people, 50 invitations, 100 links, 50 ended. */
const HUGE: DriveSize = { members: 90, holders: 10, pending: 50, links: 100, ended: 50 };

/** An address of the right length, distinct for every `n`. */
const address = (tag: string, n: number) => `5${tag}${String(n).padStart(3, "0")}`.padEnd(48, "x");

/** A big drive's panel, built from plain rows: mixed roles, a long name among the first. */
function bigPanel(
  size: DriveSize,
  over: Partial<AccessPanel> = {},
  { locked = false }: { locked?: boolean } = {},
): AccessPanel {
  const members = Array.from({ length: size.members }, (_, i) =>
    member({
      memberSs58: address("Member", i),
      memberName: i === 1 ? LONG_NAME : `Person ${i}`,
      memberEmail: `person${i}@example.com`,
      role: i % 2 ? "writer" : "reader",
    }),
  );
  const folderHolders = Array.from({ length: size.holders }, (_, j) =>
    holder({
      memberSs58: address("Holder", j),
      memberName: `Holder ${j}`,
      memberEmail: `holder${j}@example.com`,
      role: j % 2 ? "writer" : "reader",
    }),
  );
  const statuses = ["sent", "awaiting_seal", "sealed"] as const;
  const pendingInvites = Array.from({ length: size.pending }, (_, k) => ({
    ...full().pendingInvites[0],
    inviteId: `invite-${k}`,
    role: k % 2 ? "writer" : "reader",
    recipientEmail: `invitee${k + 1}@example.com`,
    emailStatus: statuses[k % 3],
  }));
  const links = Array.from({ length: size.links }, (_, a) =>
    link({
      inviteId: `link-${a}`,
      role: a % 3 ? "reader" : "writer",
      mintedByYou: a % 2 === 0,
      useCount: a % 50,
      usagePercent: Math.round(((a % 50) / 50) * 100),
      inviteUrl: locked ? undefined : `https://console.hippius.com/invite/tok${a}abcdefgh#k=SECRETKEY`,
    }),
  );
  const endedStatuses = ["revoked", "expired", "used_up"] as const;
  const inactiveLinks = Array.from({ length: size.ended }, (_, e) =>
    link({
      inviteId: `ended-${e}`,
      status: endedStatuses[e % 3],
      expiresInSecs: null,
      inviteUrl: undefined,
      linkAvailable: false,
    }),
  );
  return panel({
    members,
    folderHolders,
    pendingInvites,
    links,
    inactiveLinks,
    linksLocked: locked,
    driveMemberCount: members.length,
    ...over,
  });
}

/** The rows of the full view's windowed list. */
function fullList(name: string): HTMLElement {
  return screen.getByRole("list", { name });
}

describe("rows never run under the role", () => {
  const LONG = "Srinivasa Ramanujan Aiyangar Venkataraghavan";

  it("cuts a long name and email short, with the role in a fixed slot of its own", async () => {
    listAccessPanelMock.mockResolvedValue(
      panel({ members: [member({ memberName: LONG, memberEmail: "srinivasa.ramanujan@research.example.com" })] }),
    );
    renderPanel();
    const name = await screen.findByText(LONG);
    // Shortened in the middle to the width it has, never cut at its end.
    expect(name.closest("[data-middle-truncate]")).not.toHaveClass("truncate");
    // The words column takes what is left and clips, so nothing can paint
    // under the select beside it.
    expect(name.closest(".flex-1")).toHaveClass("min-w-0", "overflow-hidden");
    const email = screen.getByText("srinivasa.ramanujan@research.example.com").closest("[data-middle-truncate]");
    expect(email).not.toBeNull();
    expect(email).not.toHaveClass("truncate");
    const slot = screen.getByLabelText(`Role for ${LONG}`).closest("span.shrink-0");
    expect(slot).toHaveClass("w-[98px]", "shrink-0");
    // The owner's role sits in a slot of the same width, so the column lines up.
    expect(screen.getByText("Owner").parentElement).toHaveClass("w-[98px]", "shrink-0");
  });

  it("offers the full name, email and address to keyboard and screen reader users", async () => {
    listAccessPanelMock.mockResolvedValue(panel({ members: [member({ memberName: LONG, memberEmail: "sr@example.com" })] }));
    renderPanel();
    const name = await screen.findByText(LONG);
    const trigger = name.closest("[tabindex='0']")!;
    expect(trigger).toHaveAttribute("tabindex", "0");
    expect(trigger).toHaveTextContent(`${LONG}, sr@example.com, address ${ANN}`);
  });

  it("cuts a long folder tag and a long pending address short too", async () => {
    const folder = "Clients/ACME Corporation International/2026 Quarterly Reports/Final versions";
    const address = "invitee.with.a.rather.long.address@research-and-development.example.com";
    listAccessPanelMock.mockResolvedValue(
      panel({
        folderHolders: [holder({ pathPrefix: folder, folders: [folder] })],
        pendingInvites: [{ ...full().pendingInvites[0], recipientEmail: address }],
      }),
    );
    renderPanel();
    const tag = await screen.findByText(folder);
    expect(tag).toHaveClass("truncate");
    expect(tag.parentElement).toHaveClass("max-w-[65%]");
    // The address is shortened in the middle, keeping its domain; its full
    // form is on hover.
    const line = screen.getByText(address).closest("[data-middle-truncate]");
    expect(line).not.toHaveClass("truncate");
    expect(line).toHaveAttribute("title", address);
  });
});

describe("a big drive", () => {
  it("counts every group in full, in the headers and the jump bar", async () => {
    listAccessPanelMock.mockResolvedValue(bigPanel(BIG));
    renderPanel();
    expect(await screen.findByRole("heading", { name: "People 61" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Pending invites 6" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Links 45 active" })).toBeInTheDocument();
    const bar = within(screen.getByRole("navigation", { name: "Jump to a group" }));
    expect(bar.getAllByRole("button").map((b) => b.textContent)).toEqual(["People61", "Pending6", "Links45"]);
    expect(screen.getByRole("button", { name: /15 expired or revoked links/ })).toBeInTheDocument();
  });

  it("draws six people, three invitations and ten full links, then Show all with the full count", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    const big = bigPanel(BIG);
    listAccessPanelMock.mockResolvedValue(big);
    renderPanel();
    const people = within(await waitFor(() => group(/^People/)));
    // The owner and five more.
    expect(people.getAllByRole("listitem")).toHaveLength(6);
    expect(people.getByRole("button", { name: "Show all 61 people" })).toBeInTheDocument();
    const pending = within(group(/^Pending invites/));
    expect(pending.getAllByRole("listitem")).toHaveLength(3);
    expect(pending.getByRole("button", { name: "Show all 6 pending invites" })).toBeInTheDocument();
    const links = within(group(/^Links/));
    expect(links.getAllByRole("button", { name: "Revoke" })).toHaveLength(10);
    expect(links.getAllByRole("button", { name: "Copy invite link" })).toHaveLength(10);
    expect(links.getAllByText(/^console\.hippius\.com\/invite\//)).toHaveLength(10);
    expect(links.queryByText(/SECRETKEY/)).not.toBeInTheDocument();
    expect(links.getByRole("button", { name: "Show all 45 links" })).toBeInTheDocument();
    fireEvent.click(links.getAllByRole("button", { name: "Copy invite link" })[0]);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(big.links[0].inviteUrl));
  });

  it("keeps the link field, key hidden, in the Links full view", async () => {
    listAccessPanelMock.mockResolvedValue(bigPanel(BIG));
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Show all 45 links" }));
    const list = within(fullList("Links"));
    expect(list.getAllByText(/^console\.hippius\.com\/invite\//).length).toBeGreaterThan(0);
    expect(list.queryByText(/SECRETKEY/)).not.toBeInTheDocument();
    expect(list.getAllByRole("button", { name: "Copy invite link" }).length).toBeGreaterThan(0);
    expect(list.queryByRole("button", { name: "Copy link" })).not.toBeInTheDocument();
  });

  it("shows every link in full with no Show all when there are ten or fewer", async () => {
    listAccessPanelMock.mockResolvedValue(bigPanel({ ...BIG, links: 7 }));
    renderPanel();
    const links = within(await waitFor(() => group(/^Links/)));
    expect(links.getAllByRole("button", { name: "Copy invite link" })).toHaveLength(7);
    expect(links.getAllByText(/^console\.hippius\.com\/invite\//)).toHaveLength(7);
    expect(links.getAllByRole("button", { name: "Revoke" })).toHaveLength(7);
    expect(links.queryByRole("button", { name: /^Show all \d+ links$/ })).not.toBeInTheDocument();
  });

  it("still shows all ten, with no Show all, at exactly ten", async () => {
    listAccessPanelMock.mockResolvedValue(bigPanel({ ...BIG, links: 10 }));
    renderPanel();
    const links = within(await waitFor(() => group(/^Links/)));
    expect(links.getAllByRole("button", { name: "Copy invite link" })).toHaveLength(10);
    expect(links.queryByRole("button", { name: /^Show all \d+ links$/ })).not.toBeInTheDocument();
  });

  it("shows ten links and Show all past ten", async () => {
    listAccessPanelMock.mockResolvedValue(bigPanel({ ...BIG, links: 11 }));
    renderPanel();
    const links = within(await waitFor(() => group(/^Links/)));
    expect(links.getAllByRole("button", { name: "Copy invite link" })).toHaveLength(10);
    expect(links.getByRole("button", { name: "Show all 11 links" })).toBeInTheDocument();
  });

  it("dims a link while it is revoked, with Revoking in its right slot", async () => {
    revokeMock.mockReturnValue(new Promise<void>(() => {}));
    listAccessPanelMock.mockResolvedValue(bigPanel(BIG));
    renderPanel();
    const links = within(await waitFor(() => group(/^Links/)));
    fireEvent.click(links.getAllByRole("button", { name: "Revoke" })[0]);
    fireEvent.click(within(screen.getByRole("group", { name: "Revoke this link?" })).getByRole("button", { name: "Revoke" }));
    const busy = await links.findByText("Revoking…");
    const row = busy.closest("[aria-busy]");
    expect(row).toHaveClass("opacity-60");
    expect(within(row as HTMLElement).queryByRole("button", { name: "Revoke" })).not.toBeInTheDocument();
    expect(links.getAllByRole("button", { name: "Revoke" })).toHaveLength(9);
  });

  it("jumps to a group from the bar: scrolls, focuses its heading and marks it for a moment", async () => {
    const scrollTo = vi.fn();
    const original = HTMLElement.prototype.scrollTo;
    HTMLElement.prototype.scrollTo = scrollTo;
    try {
      listAccessPanelMock.mockResolvedValue(bigPanel(BIG));
      renderPanel();
      await screen.findByRole("heading", { name: "Links 45 active" });
      const bar = within(screen.getByRole("navigation", { name: "Jump to a group" }));
      fireEvent.click(bar.getByRole("button", { name: "Links 45" }));
      expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ behavior: "smooth" }));
      const heading = screen.getByRole("heading", { name: "Links 45 active" });
      expect(heading).toHaveFocus();
      expect(heading.parentElement).toHaveAttribute("data-highlighted", "true");
      await waitFor(() => expect(heading.parentElement).not.toHaveAttribute("data-highlighted"), { timeout: 2500 });
    } finally {
      HTMLElement.prototype.scrollTo = original;
    }
  });

  it("filters every group at once from the main search", async () => {
    listAccessPanelMock.mockResolvedValue(bigPanel(BIG));
    renderPanel();
    const search = await screen.findByRole("searchbox", { name: "Search people, invites and links" });
    fireEvent.change(search, { target: { value: "invitee3@" } });
    expect(screen.getByText("invitee3@example.com")).toBeInTheDocument();
    expect(screen.queryByText("invitee1@example.com")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /^People/ })).not.toBeInTheDocument();
    fireEvent.change(search, { target: { value: "zzzz" } });
    expect(screen.getByText("No one matches “zzzz”")).toBeInTheDocument();
  });

  it("opens a group's full view, lists it all behind search and chips, and goes back", async () => {
    listAccessPanelMock.mockResolvedValue(bigPanel(BIG));
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Show all 61 people" }));
    expect(screen.getByRole("heading", { name: "People 61" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Jump to a group" })).not.toBeInTheDocument();
    const search = screen.getByRole("searchbox", { name: "Search people" });

    // Folder access: the six folder holders, and nobody else.
    fireEvent.click(screen.getByRole("button", { name: "Folder access" }));
    expect(screen.getByRole("button", { name: "Folder access" })).toHaveAttribute("aria-pressed", "true");
    expect(within(fullList("People")).getAllByRole("listitem")).toHaveLength(6);
    expect(within(fullList("People")).getAllByRole("button", { name: "Change folders" })).toHaveLength(6);

    // A search by email narrows it; one that matches nothing says so.
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    fireEvent.change(search, { target: { value: "person0@" } });
    expect(within(fullList("People")).getAllByRole("listitem")).toHaveLength(1);
    fireEvent.change(search, { target: { value: "nobody-here" } });
    expect(screen.getByText("No one matches “nobody-here”")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("navigation", { name: "Jump to a group" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show all 61 people" })).toBeInTheDocument();
  });

  it("changes a role from the full view, saying Saving until Rust answers", async () => {
    let finish: () => void = () => {};
    changeRoleMock.mockReturnValue(new Promise<void>((r) => (finish = r)));
    const big = bigPanel(BIG);
    listAccessPanelMock.mockResolvedValue(big);
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Show all 61 people" }));
    const search = screen.getByRole("searchbox", { name: "Search people" });
    // Someone past the first five rows of the main view.
    const target = big.members[40];
    fireEvent.change(search, { target: { value: target.memberSs58 } });
    const select = within(fullList("People")).getByRole("combobox");
    fireEvent.click(select);
    const next = target.role === "writer" ? "Viewer" : "Editor";
    fireEvent.click(screen.getAllByText(next).at(-1)!);
    if (next === "Viewer") fireEvent.click(await screen.findByRole("button", { name: "Change role" }));
    await waitFor(() => expect(changeRoleMock).toHaveBeenCalledWith("team-docs", target.memberSs58, next === "Viewer" ? "reader" : "writer", undefined));
    expect(screen.getByText("Saving…")).toBeInTheDocument();
    finish();
    await waitFor(() => expect(screen.queryByText("Saving…")).not.toBeInTheDocument());
    // Still in the full view, on the same search.
    expect(screen.getByRole("searchbox", { name: "Search people" })).toHaveValue(target.memberSs58);
  });

  it("revokes a link from the Links full view, and lists ended links under Ended", async () => {
    revokeMock.mockReturnValue(new Promise<void>(() => {}));
    listAccessPanelMock.mockResolvedValue(bigPanel(BIG));
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Show all 45 links" }));
    const list = within(fullList("Links"));
    fireEvent.click(list.getAllByRole("button", { name: "Revoke" })[0]);
    fireEvent.click(within(screen.getByRole("group", { name: "Revoke this link?" })).getByRole("button", { name: "Revoke" }));
    await waitFor(() => expect(revokeMock).toHaveBeenCalledWith("team-docs", "link-0", undefined));
    expect(await screen.findByText("Revoking…")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Ended" }));
    expect(within(fullList("Links")).getAllByText(/^(Revoked|Expired|All uses taken) ·/).length).toBeGreaterThan(0);
    fireEvent.change(screen.getByRole("searchbox", { name: "Search links" }), { target: { value: "nobody" } });
    expect(screen.getByText("No one matches “nobody”")).toBeInTheDocument();
  });

  it("searches pending invitations by email in their full view", async () => {
    listAccessPanelMock.mockResolvedValue(bigPanel(BIG));
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Show all 6 pending invites" }));
    expect(within(fullList("Pending invites")).getAllByRole("listitem")).toHaveLength(6);
    fireEvent.change(screen.getByRole("searchbox", { name: "Search pending invites" }), { target: { value: "invitee4" } });
    expect(within(fullList("Pending invites")).getAllByRole("listitem")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Viewer" })).not.toBeInTheDocument();
  });

  it("opens straight on the people when the Share dialog's more row asked for it", async () => {
    listAccessPanelMock.mockResolvedValue(bigPanel(BIG));
    renderPanel({ label: "team-docs", folderName: "team-docs", openOn: "people" });
    expect(await screen.findByRole("list", { name: "People" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Back" })).toBeInTheDocument();
  });
});

describe("a huge drive", () => {
  it("renders every group without errors and draws only a window of a 100-row list", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      listAccessPanelMock.mockResolvedValue(bigPanel(HUGE));
      renderPanel();
      expect(await screen.findByRole("heading", { name: "People 101" })).toBeInTheDocument();
      expect(within(group(/^People/)).getAllByRole("listitem")).toHaveLength(6);
      expect(within(group(/^Pending invites/)).getAllByRole("listitem")).toHaveLength(3);
      expect(within(group(/^Links/)).getAllByRole("button", { name: "Copy invite link" })).toHaveLength(10);
      expect(screen.getByRole("button", { name: "Show all 50 pending invites" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Show all 100 links" })).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Show all 101 people" }));
      const rows = within(fullList("People")).getAllByRole("listitem");
      expect(rows.length).toBeGreaterThan(5);
      expect(rows.length).toBeLessThan(101);
      expect(rows[0]).toHaveAttribute("aria-setsize", "101");
      // A person far down the list is one search away.
      fireEvent.change(screen.getByRole("searchbox", { name: "Search people" }), { target: { value: "Srinivasa" } });
      expect(within(fullList("People")).getAllByText(LONG_NAME).length).toBeGreaterThan(0);
      expect(errors).not.toHaveBeenCalled();
    } finally {
      errors.mockRestore();
    }
  });
});

describe("the jump bar for someone the drive is shared with", () => {
  const readerOn = (members: AccessPanelMember[]) =>
    panel({ ownerSs58: OWNER, ownerIsYou: false, yourRole: "reader", canManage: false, members });
  const people = (n: number) =>
    Array.from({ length: n }, (_, i) => member({ memberSs58: `5Member${i}`.padEnd(48, "x"), memberName: `Person ${i}` }));

  it("stays hidden with five people or fewer, as in the web console", async () => {
    // The owner and four members: five people.
    listAccessPanelMock.mockResolvedValue(readerOn(people(4)));
    renderPanel();
    expect(await screen.findByRole("heading", { name: "People 5" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Jump to a group" })).not.toBeInTheDocument();
  });

  it("shows once there are more than five people", async () => {
    listAccessPanelMock.mockResolvedValue(readerOn(people(5)));
    renderPanel();
    const bar = within(await screen.findByRole("navigation", { name: "Jump to a group" }));
    expect(bar.getAllByRole("button").map((b) => b.textContent)).toEqual(["People6"]);
  });

  it("shows only People, with no pending invites or links to jump to", async () => {
    memberships.list = [
      {
        ownerSs58: OWNER,
        ownerName: "Olive",
        folderHash: "abc123",
        displayLabel: "team-docs",
        role: "reader",
        createdAt: "t",
        syncedLocally: true,
        localLabel: "team-docs",
        frozen: false,
        frozenUntil: null,
      },
    ];
    const big = bigPanel(BIG, { ownerSs58: OWNER, ownerIsYou: false, yourRole: "reader", canManage: false });
    listAccessPanelMock.mockResolvedValue(big);
    renderPanel();
    const bar = within(await screen.findByRole("navigation", { name: "Jump to a group" }));
    expect(bar.getAllByRole("button").map((b) => b.textContent)).toEqual(["People61"]);
    expect(screen.queryByRole("heading", { name: /^Pending invites/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show all 61 people" }));
    expect(within(fullList("People")).queryByRole("combobox")).not.toBeInTheDocument();
  });
});

// On a narrow window the panel is itself a dialog, so a confirmation dialog
// stacked a second one over it. Every question is asked in the row (or the
// footer), and Change folders is a view in place of the list.
describe("one dialog at a time", () => {
  beforeEach(() => {
    viewport.wide = false;
  });

  it("revokes a link from a question in its row, with the panel the only dialog", async () => {
    revokeMock.mockReturnValue(new Promise<void>(() => {}));
    renderPanel();
    const links = within(await waitFor(() => group(/^Links/)));
    fireEvent.click(links.getByRole("button", { name: "Revoke" }));
    const question = screen.getByRole("group", { name: "Revoke this link?" });
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(links.getByRole("group", { name: "Revoke this link?" })).toBe(question);
    await waitFor(() => expect(within(question).getByRole("button", { name: "Revoke" })).toHaveFocus());
    fireEvent.click(within(question).getByRole("button", { name: "Revoke" }));
    await waitFor(() => expect(revokeMock).toHaveBeenCalledWith("team-docs", "l1", undefined));
    expect(await links.findByText("Revoking…")).toBeInTheDocument();
  });

  it("puts a row back on Escape without closing the panel", async () => {
    const store = renderPanel();
    await screen.findByText("Bo");
    fireEvent.click(screen.getByRole("button", { name: "Remove access" }));
    const question = screen.getByRole("group", { name: "Remove Bo's access to their 2 folders on this drive?" });
    const remove = within(question).getByRole("button", { name: "Remove" });
    await waitFor(() => expect(remove).toHaveFocus());
    fireEvent.keyDown(remove, { key: "Escape" });
    expect(screen.queryByRole("group", { name: /Remove Bo/ })).not.toBeInTheDocument();
    expect(store.get(shareDriveModalAtom)).not.toBeNull();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Actions for Bo" })).toHaveFocus());
    expect(removeMock).not.toHaveBeenCalled();
  });

  it("asks in one row at a time", async () => {
    renderPanel();
    await screen.findByText("Bo");
    fireEvent.click(screen.getByRole("button", { name: "Remove access" }));
    expect(screen.getByRole("group", { name: /Remove Bo/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Revoke" }));
    expect(screen.getByRole("group", { name: "Revoke this link?" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: /Remove Bo/ })).not.toBeInTheDocument();
    expect(screen.getAllByRole("group", { name: /\?$/ })).toHaveLength(1);
  });

  it("asks about this folder in a folder's panel, adding the other-folders line only when they hold more", async () => {
    listAccessPanelMock.mockResolvedValue(
      panel({ folderHolders: [holder(), holder({ memberSs58: "5Cy", memberName: "Cy", folders: ["Clients/ACME"] })] }),
    );
    renderPanel({ label: "team-docs", folderName: "ACME", pathPrefix: "Clients/ACME" });
    await screen.findByText("Cy");
    const removes = screen.getAllByRole("button", { name: "Remove access" });

    fireEvent.click(removes[0]);
    const bo = screen.getByRole("group", { name: "Remove Bo's access to this folder?" });
    expect(within(bo).getByText("They also lose any other folders on this drive shared with them.")).toBeInTheDocument();
    fireEvent.click(within(bo).getByRole("button", { name: "Cancel" }));

    fireEvent.click(screen.getAllByRole("button", { name: "Remove access" })[1]);
    const cy = screen.getByRole("group", { name: "Remove Cy's access to this folder?" });
    expect(within(cy).queryByText(/also lose/)).not.toBeInTheDocument();
  });

  it("opens Change folders in place of the list, and Back returns to it", async () => {
    renderPanel();
    await screen.findByText("Bo");
    fireEvent.click(screen.getByRole("button", { name: "Change folders" }));
    const heading = screen.getByRole("heading", { name: "Change folders" });
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(screen.getByRole("dialog")).toContainElement(heading);
    expect(heading).toHaveFocus();
    // The list is gone while the view is open.
    expect(screen.queryByRole("heading", { name: /^Links/ })).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Work" })).toBeChecked();

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.queryByRole("heading", { name: "Change folders" })).not.toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: /^Links/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Actions for Bo" })).toHaveFocus();
  });

  it("leaves Change folders on Escape without closing the panel", async () => {
    const store = renderPanel();
    await screen.findByText("Bo");
    fireEvent.click(screen.getByRole("button", { name: "Change folders" }));
    const heading = screen.getByRole("heading", { name: "Change folders" });
    fireEvent.keyDown(heading, { key: "Escape" });
    expect(screen.queryByRole("heading", { name: "Change folders" })).not.toBeInTheDocument();
    expect(store.get(shareDriveModalAtom)).not.toBeNull();
  });

  it("asks before leaving in the footer, with Cancel putting the button back", async () => {
    memberships.list = [];
    listAccessPanelMock.mockResolvedValue(
      panel({ ownerSs58: OWNER, ownerIsYou: false, yourRole: "reader", canManage: false, members: [member({ memberSs58: ME, isYou: true, role: "reader" })] }),
    );
    renderPanel({ label: "team-docs", folderName: "team-docs", ownerSs58: OWNER, folderHash: "abc" });
    fireEvent.click(await screen.findByRole("button", { name: "Leave drive" }));
    const question = screen.getByRole("group", { name: /^Leave/ });
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    fireEvent.click(within(question).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Leave drive" })).toHaveFocus());
    expect(leaveMock).not.toHaveBeenCalled();
    expect(leaveByIdentityMock).not.toHaveBeenCalled();
  });
});

describe("old invite links (hcfs #686)", () => {
  const replaced = (oldInviteRevoked: boolean) => ({
    link: {
      inviteUrl: "https://console.hippius.com/invite/tok_new#i=SECRET",
      inviteId: "l2",
      role: "writer",
      expiresInSecs: 5 * DAY,
      maxUses: 38,
    },
    oldInviteRevoked,
  });

  beforeEach(() => {
    Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
  });

  it("marks a replaceable link and replaces it, copying the new link", async () => {
    listAccessPanelMock.mockResolvedValue(panel({ links: [link({ replaceable: true })] }));
    replaceInviteMock.mockResolvedValue(replaced(true));
    renderPanel();
    const links = within(await waitFor(() => group(/^Links/)));
    expect(links.getByText("Old invite link")).toBeInTheDocument();

    fireEvent.click(links.getByRole("button", { name: "Replace with a safer link" }));
    await waitFor(() => expect(replaceInviteMock).toHaveBeenCalledWith("team-docs", "l1", undefined));
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Made a safer link and copied it. The old link no longer works."),
    );
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith("https://console.hippius.com/invite/tok_new#i=SECRET");
    expect(listAccessPanelMock.mock.calls.length).toBeGreaterThan(1);
  });

  it("says so when the old link could not be turned off", async () => {
    listAccessPanelMock.mockResolvedValue(panel({ links: [link({ replaceable: true })] }));
    replaceInviteMock.mockResolvedValue(replaced(false));
    renderPanel();
    const links = within(await waitFor(() => group(/^Links/)));
    fireEvent.click(links.getByRole("button", { name: "Replace with a safer link" }));
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Made a safer link and copied it. The old link could not be turned off, so revoke it from the list.",
      ),
    );
  });

  it("offers neither the badge nor Replace on a link Rust did not mark", async () => {
    listAccessPanelMock.mockResolvedValue(panel({ links: [link()] }));
    renderPanel();
    const links = within(await waitFor(() => group(/^Links/)));
    expect(links.getByRole("button", { name: "Revoke" })).toBeInTheDocument();
    expect(links.queryByText("Old invite link")).toBeNull();
    expect(links.queryByRole("button", { name: "Replace with a safer link" })).toBeNull();
  });
});

// Manage access with opened invitations Rust reports differently (the one
// that joins on its own is pinned above, "offers Approve only on...").
// The pill's hover text and the Approve offered come from the row's
// `approval` (and its `sealState`), never from the panel's own reading of
// the key; approving the changed one goes through Approve anyway and the
// panel then shows what Rust lists next.
describe("opened invitations in Manage access", () => {
  const REQ = "5EPCUjPxiHAcNooYipQFWr9NmmXJKpNG5RhcntXwbtUySrgH";
  const opened = (id: string, email: string, over: Partial<AccessPanel["pendingInvites"][number]>) => ({
    ...full().pendingInvites[0],
    inviteId: id,
    recipientEmail: email,
    requesterSs58: REQ,
    ...over,
  });
  // Three rows: the group shows three before "Show all".
  const rows = () => [
    opened("b", "web@example.com", {
      sealState: "needs-approval",
      approval: { approvable: true, needsAcknowledgement: false, stage: "Opened · needs your approval" },
    }),
    opened("c", "changed@example.com", {
      requesterKeyFingerprint: "9f8e 7d6c 5b4a 3928",
      sealState: "key-changed",
      approval: {
        approvable: true,
        needsAcknowledgement: true,
        stage: "Opened · needs your approval",
        note: "Key changed: this isn't the account or key this invitation was delivered to or trusted for before.",
        acknowledgeDetail: `Only continue if they confirm their account is ${REQ} and their key is 9f8e 7d6c 5b4a 3928.`,
      },
    }),
    opened("d", "moved@example.com", {
      sealState: "scope-mismatch",
      approval: {
        approvable: false,
        needsAcknowledgement: false,
        stage: "Opened · can't be approved",
        note: "Listed for a different drive or folder than it was sent for. Cancel it and invite them again.",
      },
    }),
  ];
  /** The row holding `email`, found from its address. */
  const rowWith = (email: string) => {
    let el: HTMLElement | null = screen.getByText(email);
    while (el && !within(el).queryByRole("button", { name: `Cancel invite to ${email}` })) el = el.parentElement;
    return within(el!);
  };

  it("says what each row needs on hover and approves the changed key only through Approve anyway", async () => {
    listAccessPanelMock.mockResolvedValue(panel({ pendingInvites: rows() }));
    renderPanel();
    await waitFor(() => group(/^Pending invites/));

    expect(rowWith("web@example.com").getByText("Opened")).toHaveAttribute("title", "Opened · needs your approval");
    expect(rowWith("changed@example.com").getByText("Opened")).toHaveAttribute(
      "title",
      "Key changed: this isn't the account or key this invitation was delivered to or trusted for before.",
    );
    expect(rowWith("moved@example.com").getByText("Opened")).toHaveAttribute(
      "title",
      "Listed for a different drive or folder than it was sent for. Cancel it and invite them again.",
    );
    expect(rowWith("moved@example.com").queryByRole("button", { name: "Approve" })).toBeNull();

    // The changed key: Approve asks first; the answer sends what was shown.
    approveMock.mockResolvedValue({ status: "sealed" });
    listAccessPanelMock.mockResolvedValue(
      panel({ pendingInvites: rows().filter((r) => r.inviteId !== "c") }),
    );
    fireEvent.click(rowWith("changed@example.com").getByRole("button", { name: "Approve" }));
    expect(approveMock).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "Approve anyway" }));
    await waitFor(() =>
      expect(approveMock).toHaveBeenCalledWith("team-docs", "c", undefined, {
        requesterSs58: REQ,
        fingerprint: "9f8e 7d6c 5b4a 3928",
        approveAnyway: true,
      }),
    );
    await waitFor(() => expect(screen.queryByText("changed@example.com")).not.toBeInTheDocument());
    expect(screen.getByText("web@example.com")).toBeInTheDocument();
  });
});
