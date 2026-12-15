// The Share dialog: one box with two tabs (By email | By link), People with
// access, Done. By email calls only the email command; By link calls only
// the link commands, and a folder target only ever the folder one. People
// with access comes from one Rust fold and changes roles in place, putting a
// refused change back with the reason. Every refusal is shown inline, beside
// the section it is about, never only as a toast.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, configure, render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

import ShareDialog from "../ShareDialog";
import {
  driveInvitesVersionAtom,
  inviteKeyDeliveredVersionAtom,
  shareDialogAtom,
  shareDialogTabAtom,
  shareDriveModalAtom,
  type ShareDialogTab,
  type ShareDriveModalTarget,
} from "@/app/lib/global-atoms/sharesAtoms";
import type { DriveInviteInfo, ShareAccess } from "@/app/lib/tauri/sharedDrives";
import { BILLING_ROUTE } from "@/app/lib/routes";

// The dialog mounts two tab panels, a people list and a Radix portal; under a loaded
// parallel run the default one second is not always enough to find a row.
configure({ asyncUtilTimeout: 3000 });

const flags = vi.hoisted(() => ({ sharedDrives: true, folderRoles: false }));
vi.mock("@/app/lib/featureFlags", () => ({
  get SHARED_DRIVES_ENABLED() {
    return flags.sharedDrives;
  },
  get FOLDER_ROLES_ENABLED() {
    return flags.folderRoles;
  },
}));

const plan = vi.hoisted(() => ({ included: true as boolean | undefined }));
vi.mock("@/app/lib/hooks/useSharedDrivesInPlan", () => ({
  useSharedDrivesInPlan: () => plan.included,
}));

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

// Sending from a locked app runs the unlock (`emailInviteUnlock.test.tsx`
// covers it); here the app is unlocked.
vi.mock("@/app/lib/hooks/useUnlockFlow", () => ({
  useUnlockFlow: () => ({ unlock: vi.fn(async () => {}), busy: false, isOAuth: true }),
}));

const createDriveInviteMock = vi.fn();
const createFolderInviteMock = vi.fn();
const emailDriveInviteMock = vi.fn();
const emailInvitesAvailableMock = vi.fn();
const checkInviteEmailMock = vi.fn();
const listShareAccessMock = vi.fn();
const changeDriveMemberRoleMock = vi.fn();
const removeDriveMemberMock = vi.fn();
const revokeDriveInviteMock = vi.fn();
const approveEmailInviteMock = vi.fn();
const listMyDriveMembershipsMock = vi.fn();

// The wrappers are the dialog's only side effects; mocking them (not raw
// invoke) keeps these tests on the dialog's contract.
vi.mock("@/app/lib/tauri/sharedDrives", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/app/lib/tauri/sharedDrives")>();
  return {
    ...original,
    createDriveInvite: (...a: unknown[]) => createDriveInviteMock(...a),
    createFolderInvite: (...a: unknown[]) => createFolderInviteMock(...a),
    emailDriveInvite: (...a: unknown[]) => emailDriveInviteMock(...a),
    emailInvitesAvailable: (...a: unknown[]) => emailInvitesAvailableMock(...a),
    checkInviteEmail: (...a: unknown[]) => checkInviteEmailMock(...a),
    listShareAccess: (...a: unknown[]) => listShareAccessMock(...a),
    changeDriveMemberRole: (...a: unknown[]) => changeDriveMemberRoleMock(...a),
    removeDriveMember: (...a: unknown[]) => removeDriveMemberMock(...a),
    revokeDriveInvite: (...a: unknown[]) => revokeDriveInviteMock(...a),
    approveEmailInvite: (...a: unknown[]) => approveEmailInviteMock(...a),
    listMyDriveMemberships: (...a: unknown[]) => listMyDriveMembershipsMock(...a),
  };
});

const INVALID = "Enter one email address, like name@example.com.";
const EMAIL_HINT = "They get their own invite, just for them.";
const MANAGER_NOTE = /^Works once and expires within 24 hours, so they need to join by then\./;
const UPGRADE_TITLE = "Sharing is available on Plus, Max and Scale plans.";
const WEEK = 7 * 24 * 60 * 60;

const notReady = (subkind: string, message = "x") => ({ kind: "NotReady", subkind, message });

const ME = "5MeAaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const ANN = "5AnnBbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

function access(over: Partial<ShareAccess> = {}): ShareAccess {
  return {
    ownerSs58: ME,
    ownerIsYou: true,
    canManage: true,
    members: [],
    folderHolders: [],
    pendingInvites: [],
    driveMemberCount: 0,
    capacity: { memberLimit: 8, people: 0, full: false },
    emailsWithAccess: [],
    ...over,
  };
}

const REQUESTER = "5EPCUjPxiHAcNooYipQFWr9NmmXJKpNG5RhcntXwbtUySrgH";
const FINGERPRINT = "1a2b 3c4d 5e6f 7a8b";

function mailed(id: string, email: string, status: DriveInviteInfo["emailStatus"]): DriveInviteInfo {
  return {
    // An opened invitation names who opened it and their key.
    ...(status === "awaiting_seal"
      ? {
          requesterSs58: REQUESTER,
          requesterKeyFingerprint: FINGERPRINT,
          sealState: "joins-automatically" as const,
          approval: { approvable: true, needsAcknowledgement: false, stage: "Opened · they join while the app is open" },
        }
      : {}),
    inviteId: id,
    role: "reader",
    mintedBy: ME,
    expiresAt: new Date(Date.now() + 6.5 * 24 * 3600 * 1000).toISOString(),
    maxUses: 1,
    useCount: 0,
    revoked: false,
    valid: true,
    createdAt: "2026-09-20T00:00:00Z",
    recipientEmail: email,
    emailStatus: status,
  };
}

function renderDialog(
  target: ShareDriveModalTarget | null = { label: "team-docs", folderName: "team-docs" },
  tab?: ShareDialogTab,
) {
  const store = createStore();
  store.set(shareDialogAtom, target);
  if (tab) store.set(shareDialogTabAtom, tab);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Provider store={store}>{(<ShareDialog />) as ReactNode}</Provider>
    </QueryClientProvider>,
  );
  return store;
}

const folderTarget = (pathPrefix = "Clients/ACME"): ShareDriveModalTarget => ({
  label: "team-docs",
  folderName: "ACME",
  pathPrefix,
});

async function typeEmail(value: string) {
  fireEvent.change(screen.getByLabelText("Email address"), { target: { value } });
  await waitFor(() => expect(checkInviteEmailMock).toHaveBeenCalledWith(value));
  // Let Rust's verdict land, so Send is enabled before anyone presses it.
  await act(async () => {});
}

/** Picks a tab by clicking it, as a person would. */
function showTab(name: "By email" | "By link") {
  fireEvent.click(screen.getByRole("tab", { name }));
}

/** A tab's panel, shown or not, found through the tab's aria-controls. */
function tabPanel(name: "By email" | "By link") {
  const id = screen.getByRole("tab", { name }).getAttribute("aria-controls")!;
  const panel = document.getElementById(id)!;
  expect(panel).toHaveAttribute("role", "tabpanel");
  return panel;
}

/** Answers a pending invite's in-row question with "Cancel invite". */
function confirmCancelInvite() {
  fireEvent.click(within(screen.getByRole("group", { name: "Cancel this invite?" })).getByRole("button", { name: "Cancel invite" }));
}

/** Drive the custom Select: open by its aria-label, then click the option. */
function choose(selectLabel: string, option: string) {
  fireEvent.click(screen.getByLabelText(selectLabel));
  fireEvent.click(screen.getAllByText(option).at(-1)!);
}

function installClipboard() {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.assign(navigator, { clipboard: { writeText } });
  return writeText;
}

beforeEach(() => {
  vi.clearAllMocks();
  flags.sharedDrives = true;
  flags.folderRoles = false;
  plan.included = true;
  listMyDriveMembershipsMock.mockResolvedValue([]);
  emailInvitesAvailableMock.mockResolvedValue(true);
  listShareAccessMock.mockResolvedValue(access());
  // Rust owns the rule; this stand-in only has to tell good from bad.
  checkInviteEmailMock.mockImplementation(async (email: string) => {
    const trimmed = email.trim();
    if (!trimmed) return { valid: false };
    return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(trimmed) ? { valid: true } : { valid: false, message: INVALID };
  });
});

describe("the dialog", () => {
  it("renders nothing with the flag off", () => {
    flags.sharedDrives = false;
    renderDialog();
    expect(screen.queryByText(/Share “/)).not.toBeInTheDocument();
  });

  it("is titled with the drive, never a shared: wire label", () => {
    renderDialog();
    expect(screen.getByText("Share “team-docs”")).toBeInTheDocument();
  });

  it("says this drive for an unresolved shared: label", () => {
    const wire = "shared:5HHap2Pe2LaxxXp8Abcdefghijklmnop~263bad4ad83e395a";
    renderDialog({ label: wire, folderName: wire });
    expect(screen.getByText("Share “this drive”")).toBeInTheDocument();
    expect(screen.queryByText(/shared:5HHap/)).not.toBeInTheDocument();
  });

  it("is titled with the folder path for a folder", () => {
    renderDialog(folderTarget());
    expect(screen.getByText("Share “Clients/ACME”")).toBeInTheDocument();
  });

  it("puts the By email | By link box first, then People with access, then one Done", async () => {
    renderDialog();
    await screen.findByText("(1)");
    const tablist = screen.getByRole("tablist", { name: "How to share" });
    const people = screen.getByRole("heading", { name: "People with access (1)" });
    const done = screen.getByRole("button", { name: "Done" });
    expect(tablist.compareDocumentPosition(people) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(people.compareDocumentPosition(done) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The old separate sections are gone.
    const headings = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(headings).toEqual(["People with access (1)"]);
    expect(screen.getAllByRole("button", { name: "Done" })).toHaveLength(1);
    // No Copy link in the footer: copying belongs to a created link.
    expect(screen.queryByRole("button", { name: "Copy link" })).not.toBeInTheDocument();
  });

  it("says who has access under a drive's title", async () => {
    listShareAccessMock.mockResolvedValue(
      access({ members: [{ memberSs58: ANN, role: "writer", isYou: false }] }),
    );
    renderDialog();
    expect(await screen.findByText("Drive · 2 people have access")).toBeInTheDocument();
  });

  it("names the folder and its drive under a folder's title", () => {
    renderDialog(folderTarget());
    expect(screen.getByText("Clients/ACME in team-docs")).toBeInTheDocument();
  });

  it("closes on Done", () => {
    const store = renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(store.get(shareDialogAtom)).toBeNull();
  });
});

describe("the tabs", () => {
  it("offers By email then By link, and opens on By email", () => {
    renderDialog();
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual(["By email", "By link"]);
    expect(screen.getByRole("tab", { name: "By email" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "By link" })).toHaveAttribute("aria-selected", "false");
    expect(screen.getByLabelText("Email address")).toBeVisible();
  });

  it("switches panels on a click, each tab tied to its panel", () => {
    renderDialog();
    showTab("By link");
    expect(screen.getByRole("tab", { name: "By link" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("button", { name: "Create link" })).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Email address" })).not.toBeInTheDocument();
    expect(tabPanel("By link")).toHaveAttribute("aria-labelledby", screen.getByRole("tab", { name: "By link" }).id);
    showTab("By email");
    expect(screen.getByRole("textbox", { name: "Email address" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create link" })).not.toBeInTheDocument();
  });

  it("is one tab stop, moved with the arrow keys, Home and End", () => {
    renderDialog();
    const email = screen.getByRole("tab", { name: "By email" });
    const link = screen.getByRole("tab", { name: "By link" });
    expect([email.tabIndex, link.tabIndex]).toEqual([0, -1]);
    email.focus();
    fireEvent.keyDown(email, { key: "ArrowRight" });
    expect(link).toHaveFocus();
    expect(link).toHaveAttribute("aria-selected", "true");
    expect([email.tabIndex, link.tabIndex]).toEqual([-1, 0]);
    fireEvent.keyDown(link, { key: "ArrowRight" });
    expect(email).toHaveFocus();
    fireEvent.keyDown(email, { key: "End" });
    expect(link).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(link, { key: "Home" });
    expect(email).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(email, { key: "ArrowLeft" });
    expect(link).toHaveFocus();
  });

  it("really hides the inactive panel, attribute and class, though its flex layout", () => {
    renderDialog();
    const link = tabPanel("By link");
    expect(link).toHaveAttribute("hidden");
    expect(link.className.split(/\s+/)).toContain("hidden");
    expect(link).not.toBeVisible();
    expect(tabPanel("By email")).not.toHaveAttribute("hidden");
    showTab("By link");
    expect(tabPanel("By email")).toHaveAttribute("hidden");
    expect(tabPanel("By email").className.split(/\s+/)).toContain("hidden");
    expect(tabPanel("By link")).toBeVisible();
  });

  it("keeps a typed address through a look at By link", async () => {
    renderDialog();
    await typeEmail("ada@example.com");
    showTab("By link");
    showTab("By email");
    expect(screen.getByLabelText("Email address")).toHaveValue("ada@example.com");
    expect(screen.getByRole("button", { name: "Send invite" })).toBeEnabled();
  });

  it("remembers the tab for the session, across a close and a reopen", () => {
    const store = renderDialog();
    showTab("By link");
    expect(store.get(shareDialogTabAtom)).toBe("link");
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
    act(() => store.set(shareDialogAtom, { label: "other-drive", folderName: "other-drive" }));
    expect(screen.getByRole("tab", { name: "By link" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("button", { name: "Create link" })).toBeInTheDocument();
  });

  it("opens on the tab it is asked for", () => {
    renderDialog(undefined, "link");
    expect(screen.getByRole("tab", { name: "By link" })).toHaveAttribute("aria-selected", "true");
  });
});

// Sharing is on Plus, Max and Scale. Rust decides (`canShareDrives`); the
// dialog reads it through `useSharedDrivesInPlan`, mocked here as `plan`.
describe("a plan without sharing (Free, Starter)", () => {
  const withAnn = () =>
    access({
      members: [{ memberSs58: ANN, role: "writer", memberName: "Ann", memberEmail: "ann@example.com", isYou: false }],
    });

  it("puts the upgrade card in place of the whole tabbed box", async () => {
    plan.included = false;
    renderDialog();
    expect(screen.getByText(UPGRADE_TITLE)).toBeInTheDocument();
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
    expect(screen.queryAllByRole("tabpanel", { hidden: true })).toHaveLength(0);
    expect(screen.queryByLabelText("Email address")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send invite", hidden: true })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create link", hidden: true })).not.toBeInTheDocument();
    // Not an error and not a toast: the card is the whole answer.
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
    expect(await screen.findByText("(1)")).toBeInTheDocument();
  });

  it("takes them to the Drive plans and closes the dialog", () => {
    plan.included = false;
    const store = renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "Upgrade plan" }));
    expect(push).toHaveBeenCalledWith(BILLING_ROUTE);
    expect(store.get(shareDialogAtom)).toBeNull();
  });

  it("does the same for a folder", () => {
    plan.included = false;
    flags.folderRoles = true;
    renderDialog(folderTarget());
    expect(screen.getByText(UPGRADE_TITLE)).toBeInTheDocument();
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create link", hidden: true })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Email address")).not.toBeInTheDocument();
  });

  // Someone who downgraded still sees who has access and can take it away.
  it("still lists people and removes them", async () => {
    plan.included = false;
    listShareAccessMock.mockResolvedValue(withAnn());
    removeDriveMemberMock.mockResolvedValue(undefined);
    renderDialog();
    await screen.findByText("Ann");
    choose("Role for Ann", "Remove access");
    listShareAccessMock.mockResolvedValue(access());
    fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
    await waitFor(() => expect(removeDriveMemberMock).toHaveBeenCalledWith("team-docs", ANN, undefined));
    await waitFor(() => expect(screen.queryByText("Ann")).not.toBeInTheDocument());
  });

  // Approving a waiting invitation adds someone; cancelling it does not.
  it("offers Cancel on a waiting invitation but not Approve", async () => {
    plan.included = false;
    listShareAccessMock.mockResolvedValue(
      access({ pendingInvites: [mailed("i2", "opened@example.com", "awaiting_seal")] }),
    );
    revokeDriveInviteMock.mockResolvedValue(undefined);
    renderDialog();
    await screen.findByText("opened@example.com");
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel invite to opened@example.com" }));
    confirmCancelInvite();
    await waitFor(() => expect(revokeDriveInviteMock).toHaveBeenCalledWith("team-docs", "i2", undefined));
  });
});

// The server refuses a join past the owner's plan limit only when the person
// tries to join. Rust says when the drive is already full, and the dialog
// warns before anything is sent, in the box's place.
describe("a full drive", () => {
  const FULL = "This drive is full";
  const LINKS = "Links you've already shared won't let anyone new in until there's room.";
  const fullDrive = (over: Partial<ShareAccess> = {}) =>
    access({
      members: [{ memberSs58: ANN, role: "writer", memberName: "Ann", memberEmail: "ann@example.com", isYou: false }],
      capacity: { memberLimit: 8, people: 8, full: true },
      emailsWithAccess: ["ann@example.com"],
      ...over,
    });

  it("warns the owner with the count, first in the tab box, above the email field", async () => {
    listShareAccessMock.mockResolvedValue(fullDrive());
    renderDialog();
    const title = await screen.findByText(FULL);
    expect(screen.getByText("8 of 8 people, plus you. Upgrade your plan to add more.")).toBeInTheDocument();
    expect(screen.getByText(LINKS)).toBeInTheDocument();
    const tablist = screen.getByRole("tablist", { name: "How to share" });
    const field = screen.getByLabelText("Email address");
    // Under the tabs, above the form: in document order tabs, warning, field.
    expect(tablist.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(title.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(tablist.closest("[data-share-add]")).toContainElement(title);
    // People already in stay listed and removable.
    expect(screen.getByText("Ann")).toBeInTheDocument();
    expect(screen.queryByText(UPGRADE_TITLE)).not.toBeInTheDocument();
  });

  it("says the count as it is after a downgrade", async () => {
    listShareAccessMock.mockResolvedValue(fullDrive({ capacity: { memberLimit: 3, people: 5, full: true } }));
    renderDialog();
    expect(await screen.findByText("5 of 3 people, plus you. Upgrade your plan to add more.")).toBeInTheDocument();
  });

  it("sends the owner to the plans and closes the dialog", async () => {
    listShareAccessMock.mockResolvedValue(fullDrive());
    const store = renderDialog();
    await screen.findByText(FULL);
    fireEvent.click(screen.getByRole("button", { name: "Upgrade plan" }));
    expect(push).toHaveBeenCalledWith(BILLING_ROUTE);
    expect(store.get(shareDialogAtom)).toBeNull();
  });

  it("disables Send and the role for someone new, and hides the email hint", async () => {
    listShareAccessMock.mockResolvedValue(fullDrive());
    renderDialog();
    await screen.findByText(FULL);
    expect(screen.queryByText(EMAIL_HINT)).not.toBeInTheDocument();
    await typeEmail("new@example.com");
    expect(screen.getByRole("button", { name: "Send invite" })).toBeDisabled();
    expect(screen.getByLabelText("Invite role")).toBeDisabled();
    fireEvent.submit(screen.getByLabelText("Email address").closest("form")!);
    expect(emailDriveInviteMock).not.toHaveBeenCalled();
  });

  // Someone already on the drive takes no new place.
  it("lets an email go to someone already on the drive", async () => {
    listShareAccessMock.mockResolvedValue(fullDrive());
    emailDriveInviteMock.mockResolvedValue({ inviteId: "i9" });
    renderDialog();
    await screen.findByText(FULL);
    await typeEmail("Ann@Example.com");
    const send = screen.getByRole("button", { name: "Send invite" });
    expect(send).toBeEnabled();
    expect(screen.getByLabelText("Invite role")).toBeEnabled();
    fireEvent.click(send);
    await waitFor(() => expect(emailDriveInviteMock).toHaveBeenCalled());
  });

  it("disables Create link", async () => {
    listShareAccessMock.mockResolvedValue(fullDrive());
    renderDialog(undefined, "link");
    await screen.findByText(FULL);
    expect(screen.getByRole("button", { name: "Create link" })).toBeDisabled();
    // What a link does still reads under the disabled button.
    expect(screen.getByText("Anyone with the link can join until it expires.")).toBeInTheDocument();
  });

  it("warns on a folder too, since a folder invite adds a person", async () => {
    flags.folderRoles = true;
    listShareAccessMock.mockResolvedValue(fullDrive({ capacity: { memberLimit: 3, people: 3, full: true } }));
    renderDialog(folderTarget(), "link");
    expect(await screen.findByText("3 of 3 people, plus you. Upgrade your plan to add more.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create link" })).toBeDisabled();
  });

  it("keeps everything enabled while there is room", async () => {
    listShareAccessMock.mockResolvedValue(fullDrive({ capacity: { memberLimit: 8, people: 7, full: false } }));
    renderDialog();
    await screen.findByText("Ann");
    expect(screen.queryByText(FULL)).not.toBeInTheDocument();
    expect(screen.getByText(EMAIL_HINT)).toBeInTheDocument();
    await typeEmail("new@example.com");
    expect(screen.getByRole("button", { name: "Send invite" })).toBeEnabled();
  });

  it("puts the controls back once someone is removed and there is room again", async () => {
    listShareAccessMock.mockResolvedValue(fullDrive());
    removeDriveMemberMock.mockResolvedValue(undefined);
    renderDialog(undefined, "link");
    await screen.findByText(FULL);
    listShareAccessMock.mockResolvedValue(access({ capacity: { memberLimit: 8, people: 7, full: false } }));
    choose("Role for Ann", "Remove access");
    fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
    await waitFor(() => expect(screen.queryByText(FULL)).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Create link" })).toBeEnabled();
  });

  // Rust is the backstop: a drive that filled up after the list was read is
  // refused on the send, in red, and the list is read again.
  it("says nothing was sent, as an error, when Rust refuses a link as full", async () => {
    listShareAccessMock.mockResolvedValue(access());
    createDriveInviteMock.mockRejectedValue(notReady("DRIVE_FULL"));
    renderDialog(undefined, "link");
    await screen.findByText("(1)");
    listShareAccessMock.mockResolvedValue(fullDrive());
    fireEvent.click(screen.getByRole("button", { name: "Create link" }));
    const refused = await screen.findByText("Nothing was sent. This drive is full.");
    expect(refused.closest("[role=alert]")).not.toBeNull();
    expect(await screen.findByText(FULL)).toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("says nothing was sent when Rust refuses an email as full", async () => {
    listShareAccessMock.mockResolvedValue(access());
    emailDriveInviteMock.mockRejectedValue(notReady("DRIVE_FULL"));
    renderDialog();
    await screen.findByText("(1)");
    await typeEmail("new@example.com");
    fireEvent.click(screen.getByRole("button", { name: "Send invite" }));
    expect(await screen.findByText("Nothing was sent. This drive is full.")).toBeInTheDocument();
  });

  it("tells a Manager the owner's count, with no upgrade button", async () => {
    const OWNER = "5OwnerCccccccccccccccccccccccccccccccccccccccccccc";
    listMyDriveMembershipsMock.mockResolvedValue([
      { ownerSs58: OWNER, folderHash: "abc", displayLabel: "team-docs", role: "manager", createdAt: "t", syncedLocally: false, localLabel: null },
    ]);
    listShareAccessMock.mockResolvedValue(
      fullDrive({
        ownerSs58: OWNER,
        ownerIsYou: false,
        members: [
          { memberSs58: ME, memberName: "Me", role: "manager", isYou: true },
          { memberSs58: ANN, memberName: "Ann", role: "writer", isYou: false },
        ],
      }),
    );
    renderDialog({ label: "team-docs", folderName: "team-docs", ownerSs58: OWNER, folderHash: "abc" });
    expect(await screen.findByText(FULL)).toBeInTheDocument();
    expect(
      screen.getByText("8 of 8 people, plus the owner. Remove someone, or ask the owner to upgrade their plan."),
    ).toBeInTheDocument();
    expect(screen.getByText(LINKS)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Upgrade plan" })).not.toBeInTheDocument();
  });

  // Nothing in the warning talks about buying seats: there are none to buy.
  it("never mentions seats", async () => {
    listShareAccessMock.mockResolvedValue(fullDrive());
    renderDialog();
    await screen.findByText(FULL);
    expect(screen.queryByText(/seat/i)).not.toBeInTheDocument();
  });
});

describe("while the plan is loading", () => {
  it("shows one skeleton where the tabbed box goes, and no upgrade card", () => {
    plan.included = undefined;
    renderDialog();
    expect(screen.getAllByRole("status", { name: "Loading sharing options" })).toHaveLength(1);
    expect(screen.queryByText(UPGRADE_TITLE)).not.toBeInTheDocument();
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Email address")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create link", hidden: true })).not.toBeInTheDocument();
    // The people list does not wait on the plan.
    expect(listShareAccessMock).toHaveBeenCalled();
  });

  it("swaps the skeletons for the controls once the plan allows sharing", async () => {
    plan.included = undefined;
    const store = renderDialog();
    expect(screen.queryByLabelText("Email address")).not.toBeInTheDocument();
    plan.included = true;
    // The same target again re-renders the dialog, which reads the answer.
    act(() => store.set(shareDialogAtom, { label: "team-docs", folderName: "team-docs" }));
    expect(await screen.findByLabelText("Email address")).toBeInTheDocument();
    showTab("By link");
    expect(screen.getByRole("button", { name: "Create link" })).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Loading sharing options" })).not.toBeInTheDocument();
  });
});

describe("By email", () => {
  it("sends through the email command only, and stays open for the next person", async () => {
    emailDriveInviteMock.mockResolvedValue({ inviteId: "i1" });
    const store = renderDialog();
    await typeEmail("ada@example.com");
    choose("Invite role", "Viewer");
    fireEvent.click(screen.getByRole("button", { name: "Send invite" }));

    await waitFor(() =>
      expect(emailDriveInviteMock).toHaveBeenCalledWith("team-docs", "ada@example.com", {
        role: "reader",
        target: undefined,
      }),
    );
    expect(await screen.findByText("Invite sent to ada@example.com")).toBeInTheDocument();
    expect(screen.getByLabelText("Email address")).toHaveValue("");
    expect(createDriveInviteMock).not.toHaveBeenCalled();
    expect(createFolderInviteMock).not.toHaveBeenCalled();
    // Still open, and the Links tab is told to reload.
    expect(store.get(shareDialogAtom)).not.toBeNull();
    expect(store.get(driveInvitesVersionAtom)).toBe(1);
  });

  it("sends as Editor by default for a drive, and leaves the expiry to Rust", async () => {
    emailDriveInviteMock.mockResolvedValue({ inviteId: "i1" });
    renderDialog();
    await typeEmail("ada@example.com");
    fireEvent.click(screen.getByRole("button", { name: "Send invite" }));
    await waitFor(() => expect(emailDriveInviteMock).toHaveBeenCalled());
    const [, , opts] = emailDriveInviteMock.mock.calls[0];
    expect(opts.role).toBe("writer");
    expect(opts).not.toHaveProperty("expiresInSecs");
  });

  it("is one field and one line at rest; the role and Send appear once there is text", async () => {
    renderDialog();
    expect(screen.getByLabelText("Email address")).toBeInTheDocument();
    expect(screen.getByText(EMAIL_HINT)).toBeInTheDocument();
    expect(screen.queryByLabelText("Invite role")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send invite" })).not.toBeInTheDocument();
    await typeEmail("a");
    expect(screen.getByLabelText("Invite role")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send invite" })).toBeInTheDocument();
    // The Manager note is for a Manager only; Editor is the default.
    expect(screen.queryByText(MANAGER_NOTE)).not.toBeInTheDocument();
    await typeEmail("");
    expect(screen.queryByLabelText("Invite role")).not.toBeInTheDocument();
    expect(screen.getByText(EMAIL_HINT)).toBeInTheDocument();
  });

  it("offers Viewer, Editor and Manager for a drive", async () => {
    renderDialog();
    await typeEmail("ada@example.com");
    fireEvent.click(screen.getByLabelText("Invite role"));
    expect(screen.getAllByText("Editor").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Viewer").length).toBeGreaterThan(0);
    expect(screen.getByRole("option", { name: /^Manager/ })).toBeInTheDocument();
    expect(screen.queryByText(/To add a Manager/)).not.toBeInTheDocument();
    expect(screen.getByText(EMAIL_HINT)).toBeInTheDocument();
  });

  it("emails a Manager invite, says it works once within 24 hours, and leaves the expiry to Rust", async () => {
    emailDriveInviteMock.mockResolvedValue({ inviteId: "i1" });
    renderDialog();
    await typeEmail("ada@example.com");
    choose("Invite role", "Manager");
    expect(screen.getByText(MANAGER_NOTE)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Send invite" }));
    await waitFor(() =>
      expect(emailDriveInviteMock).toHaveBeenCalledWith("team-docs", "ada@example.com", {
        role: "manager",
        target: undefined,
      }),
    );
  });

  it("drops the Manager note when the role goes back to Editor", async () => {
    renderDialog();
    await typeEmail("ada@example.com");
    choose("Invite role", "Manager");
    expect(screen.getByText(MANAGER_NOTE)).toBeInTheDocument();
    choose("Invite role", "Editor");
    expect(screen.queryByText(MANAGER_NOTE)).not.toBeInTheDocument();
  });

  it("checks the address with Rust and says what is wrong once the field is left", async () => {
    renderDialog();
    await typeEmail("ada");
    const send = screen.getByRole("button", { name: "Send invite" });
    expect(send).toBeDisabled();
    // Not while typing.
    expect(screen.queryByText(INVALID)).not.toBeInTheDocument();
    fireEvent.blur(screen.getByLabelText("Email address"));
    expect(screen.getByText(INVALID)).toBeInTheDocument();
    expect(screen.getByLabelText("Email address")).toHaveAttribute("aria-invalid", "true");

    await typeEmail("ada@example.com");
    await waitFor(() => expect(screen.getByRole("button", { name: "Send invite" })).toBeEnabled());
    expect(screen.queryByText(INVALID)).not.toBeInTheDocument();
  });

  it("never sends an address Rust refused, even on Enter", async () => {
    renderDialog();
    await typeEmail("ada");
    fireEvent.submit(screen.getByLabelText("Email address").closest("form")!);
    await waitFor(() => expect(screen.getByText(INVALID)).toBeInTheDocument());
    expect(emailDriveInviteMock).not.toHaveBeenCalled();
  });

  it("says email is coming soon, before typing, when the probe knows", async () => {
    emailInvitesAvailableMock.mockResolvedValue(false);
    renderDialog();
    expect(
      await screen.findByText("Email invites are coming soon. For now, copy the invite link and send it yourself."),
    ).toBeInTheDocument();
    await typeEmail("ada@example.com");
    expect(screen.getByRole("button", { name: "Send invite" })).toBeDisabled();
  });

  const EMAIL_CASES: Array<[string, unknown, string]> = [
    [
      "no mail service (503)",
      notReady("EMAIL_INVITES_UNAVAILABLE"),
      "Email invites are coming soon. For now, copy the invite link and send it yourself.",
    ],
    [
      "rate limited (429), with the wait",
      notReady("RATE_LIMITED", "You've sent too many invites to this address today. Try again in 24h."),
      "You've sent too many invites to this address today. Try again in 24h.",
    ],
    [
      "the send failed (502)",
      { kind: "Validation", message: "The invitation email could not be sent, so the invite was cancelled. Try again." },
      "The invitation email could not be sent, so the invite was cancelled. Try again.",
    ],
    [
      "shared drives off on this server",
      notReady("SHARED_DRIVES_UNAVAILABLE"),
      "Shared drives aren't available on your server yet.",
    ],
  ];

  it.each(EMAIL_CASES)("shows %s inline, never only as a toast", async (_name, err, text) => {
    emailDriveInviteMock.mockRejectedValue(err);
    renderDialog();
    await typeEmail("ada@example.com");
    fireEvent.click(screen.getByRole("button", { name: "Send invite" }));
    await waitFor(() => expect(tabPanel("By email")).toHaveTextContent(text));
    // The address stays, so trying again is one click.
    expect(screen.getByLabelText("Email address")).toHaveValue("ada@example.com");
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.info).not.toHaveBeenCalled();
    // The link tab is untouched.
    expect(tabPanel("By link")).not.toHaveTextContent(text);
  });

  // The server is the authority: a plan the app thought could share still
  // ends on the same upgrade card, never a raw error.
  it("turns a 403 not-entitled into the upgrade card, keeping the people", async () => {
    emailDriveInviteMock.mockRejectedValue(notReady("SHARED_DRIVES_NOT_ENTITLED"));
    renderDialog();
    await typeEmail("ada@example.com");
    fireEvent.click(screen.getByRole("button", { name: "Send invite" }));
    expect(await screen.findByText(UPGRADE_TITLE)).toBeInTheDocument();
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Email address")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create link", hidden: true })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /People with access/ })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Upgrade plan" }));
    expect(push).toHaveBeenCalledWith(BILLING_ROUTE);
  });
});

describe("By link", () => {
  it("creates through the drive link command only and shows the link with its key hidden", async () => {
    const writeText = installClipboard();
    createDriveInviteMock.mockResolvedValue({
      inviteUrl: "https://console.example.com/invite/tok#k=abc",
      role: "writer",
      expiresInSecs: WEEK,
      maxUses: 50,
    });
    const store = renderDialog();
    showTab("By link");
    fireEvent.click(screen.getByRole("button", { name: "Create link" }));

    await waitFor(() =>
      expect(createDriveInviteMock).toHaveBeenCalledWith("team-docs", {
        expiresInSecs: WEEK,
        role: "writer",
        target: undefined,
      }),
    );
    expect(emailDriveInviteMock).not.toHaveBeenCalled();
    expect(createFolderInviteMock).not.toHaveBeenCalled();
    expect(await screen.findByText("https://console.example.com/invite/tok…")).toBeInTheDocument();
    expect(screen.queryByText(/#k=/)).not.toBeInTheDocument();
    expect(screen.getByText("Editor · Expires in 7 days · Up to 50 uses")).toBeInTheDocument();
    expect(screen.getByText("Anyone with the link")).toBeInTheDocument();
    expect(store.get(driveInvitesVersionAtom)).toBe(1);

    // Copy writes the FULL link and says so with a check.
    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("https://console.example.com/invite/tok#k=abc"));
    expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();

    // And another link is one click away.
    fireEvent.click(screen.getByRole("button", { name: "Create another link" }));
    expect(screen.getByRole("button", { name: "Create link" })).toBeInTheDocument();
  });

  it("keeps access, expiry and Create link on one non-wrapping row at dialog width", () => {
    renderDialog();
    showTab("By link");
    const row = screen.getByTestId("general-access-controls");
    const access = screen.getByLabelText("Link access");
    const expires = screen.getByLabelText("Link expires");
    const create = screen.getByRole("button", { name: "Create link" });
    for (const control of [access, expires, create]) expect(row).toContainElement(control);

    // The row is keyed to the dialog column (a container query), never wraps,
    // and the selects' own group dissolves into it at that width.
    const rowClasses = row.className.split(/\s+/);
    expect(rowClasses).toEqual(expect.arrayContaining(["@md:flex-row", "@md:flex-nowrap"]));
    expect(row.className).not.toMatch(/(^|\s)(\S+:)?flex-wrap(\s|$)/);
    expect(row.parentElement?.closest(".\\@container")).not.toBeNull();
    // Each select sits in a field (label over select) inside the selects'
    // group, which dissolves into the row at that width.
    const accessField = access.parentElement?.parentElement;
    const expiresField = expires.parentElement?.parentElement;
    expect(accessField?.parentElement?.className).toContain("@md:contents");
    expect(expiresField?.parentElement).toBe(accessField?.parentElement);

    // Bottom-aligned, so the button lines up with the selects, not the labels.
    expect(rowClasses).toContain("@md:items-end");

    // A compact fixed width for Access; the expiry select grows into the
    // rest of the row so there is no empty gap before the button, which
    // keeps its natural width, flush right.
    expect(accessField?.className).toContain("@md:w-[120px]");
    expect(accessField?.className).toContain("@md:flex-none");
    expect(expiresField?.className.split(/\s+/)).toEqual(expect.arrayContaining(["@md:flex-1", "min-w-0"]));
    expect(expiresField?.className).not.toContain("@md:flex-none");
    expect(create.className).toContain("@md:ml-auto");
    expect(create.className).toContain("@md:w-auto");
    expect(create.className).toContain("h-[34px]");
  });

  it("labels the access and expiry selects and ties each label to its select", () => {
    renderDialog();
    showTab("By link");
    const row = screen.getByTestId("general-access-controls");
    const access = screen.getByLabelText("Link access");
    const expires = screen.getByLabelText("Link expires");

    const accessLabel = screen.getByText("Access", { selector: "label" });
    const expiresLabel = screen.getByText("Link expires", { selector: "label" });
    expect(access.id).not.toBe("");
    expect(expires.id).not.toBe("");
    expect(accessLabel).toHaveAttribute("for", access.id);
    expect(expiresLabel).toHaveAttribute("for", expires.id);
    expect(screen.getByLabelText("Access", { selector: "button" })).toBe(access);

    // The labels travel with their selects, inside the one row container.
    expect(accessLabel.parentElement).toContainElement(access);
    expect(expiresLabel.parentElement).toContainElement(expires);
    for (const el of [accessLabel, expiresLabel, access, expires, screen.getByRole("button", { name: "Create link" })]) {
      expect(row).toContainElement(el);
    }
  });

  it("says anyone with a drive link can join until it expires, or until revoked when it never does", () => {
    renderDialog();
    showTab("By link");
    expect(screen.getByText("Anyone with the link can join until it expires.")).toBeInTheDocument();
    choose("Link expires", "Never expires");
    expect(screen.getByText("Anyone with the link can join until you revoke it.")).toBeInTheDocument();
  });

  it("says a never-expiring link lasts until revoked once it is made", async () => {
    createDriveInviteMock.mockResolvedValue({
      inviteUrl: "https://x/invite/t#k=e",
      role: "writer",
      expiresInSecs: 3153600000,
      maxUses: 50,
    });
    renderDialog();
    showTab("By link");
    choose("Link expires", "Never expires");
    fireEvent.click(screen.getByRole("button", { name: "Create link" }));
    expect(await screen.findByText("Anyone with the link")).toBeInTheDocument();
    expect(screen.getByText("Anyone with the link can join until you revoke it.")).toBeInTheDocument();
  });

  it("revokes the link it just made, by the id Rust returned", async () => {
    installClipboard();
    createDriveInviteMock.mockResolvedValue({
      inviteUrl: "https://x/invite/t#k=e",
      inviteId: "inv-1",
      role: "writer",
      expiresInSecs: WEEK,
      maxUses: 50,
    });
    revokeDriveInviteMock.mockResolvedValue(undefined);
    const store = renderDialog();
    showTab("By link");
    fireEvent.click(screen.getByRole("button", { name: "Create link" }));
    fireEvent.click(await screen.findByRole("button", { name: "Revoke" }));
    await waitFor(() => expect(revokeDriveInviteMock).toHaveBeenCalledWith("team-docs", "inv-1", undefined));
    expect(await screen.findByText("That link was revoked and no longer works.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create link" })).toBeInTheDocument();
    expect(store.get(driveInvitesVersionAtom)).toBe(2);
  });

  it("offers Viewer, Editor and Manager for a drive, and keeps Manager's limits", () => {
    renderDialog();
    showTab("By link");
    choose("Link access", "Manager");
    expect(screen.getByLabelText("Link expires")).toHaveTextContent("24 hours");
    expect(screen.getByText(/Works once and expires within 24 hours/)).toBeInTheDocument();
  });

  it("describes a manager link as single use, from what Rust sent", async () => {
    createDriveInviteMock.mockResolvedValue({
      inviteUrl: "https://x/invite/t#k=e",
      role: "manager",
      expiresInSecs: 24 * 60 * 60,
      maxUses: 1,
    });
    renderDialog();
    showTab("By link");
    choose("Link access", "Manager");
    fireEvent.click(screen.getByRole("button", { name: "Create link" }));
    expect(await screen.findByText("Manager · Expires in 24 hours · Single use")).toBeInTheDocument();
  });

  const LINK_CASES: Array<[string, unknown, string]> = [
    ["shared drives off on this server", notReady("SHARED_DRIVES_UNAVAILABLE"), "Shared drives aren't available on your server yet."],
    ["a server error Rust worded", { kind: "Hcfs", message: "server exploded" }, "server exploded"],
  ];

  it.each(LINK_CASES)("shows %s inline under the link choices", async (_name, err, text) => {
    createDriveInviteMock.mockRejectedValue(err);
    renderDialog();
    showTab("By link");
    fireEvent.click(screen.getByRole("button", { name: "Create link" }));
    await waitFor(() => expect(tabPanel("By link")).toHaveTextContent(text));
    expect(screen.getByRole("button", { name: "Create link" })).toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("turns a 403 not-entitled into the upgrade card", async () => {
    createDriveInviteMock.mockRejectedValue(notReady("SHARED_DRIVES_NOT_ENTITLED"));
    renderDialog();
    showTab("By link");
    fireEvent.click(screen.getByRole("button", { name: "Create link" }));
    expect(await screen.findByText(UPGRADE_TITLE)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create link" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Email address")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Upgrade plan" }));
    expect(push).toHaveBeenCalledWith(BILLING_ROUTE);
  });
});

describe("a folder target", () => {
  it("without folder roles: link only, view only, through the folder command only", async () => {
    createFolderInviteMock.mockResolvedValue({
      inviteUrl: "https://x/invite/t#k=e",
      role: "reader",
      expiresInSecs: WEEK,
      maxUses: 1,
    });
    renderDialog(folderTarget());
    // By email says folder email is coming, with no field and no mail probe.
    expect(tabPanel("By email")).toHaveTextContent(
      "Email invites for a single folder are coming soon. For now, copy the invite link and send it yourself.",
    );
    expect(screen.queryByLabelText("Email address")).not.toBeInTheDocument();
    expect(emailInvitesAvailableMock).not.toHaveBeenCalled();
    showTab("By link");
    fireEvent.click(screen.getByLabelText("Link access"));
    expect(screen.queryByRole("option", { name: "Editor" })).not.toBeInTheDocument();
    // Picking the only option closes the list again.
    fireEvent.click(screen.getAllByText("Viewer").at(-1)!);

    fireEvent.click(screen.getByRole("button", { name: "Create link" }));
    await waitFor(() =>
      expect(createFolderInviteMock).toHaveBeenCalledWith("team-docs", "Clients/ACME", {
        expiresInSecs: WEEK,
        role: "reader",
        target: undefined,
      }),
    );
    expect(createDriveInviteMock).not.toHaveBeenCalled();
    expect(await screen.findByText("Viewer · Expires in 7 days · Single use")).toBeInTheDocument();
  });

  // The folder path's PRESENCE makes it a folder. An empty one still goes to
  // the folder command, which refuses it, and never becomes a drive invite.
  it("never falls back to a whole-drive link, even with an empty folder path", async () => {
    createFolderInviteMock.mockRejectedValue({ kind: "Validation", message: "A folder invite needs a folder path." });
    renderDialog(folderTarget(""));
    showTab("By link");
    fireEvent.click(screen.getByRole("button", { name: "Create link" }));
    await waitFor(() => expect(createFolderInviteMock).toHaveBeenCalledWith("team-docs", "", expect.anything()));
    expect(createDriveInviteMock).not.toHaveBeenCalled();
    expect(await screen.findByText("A folder invite needs a folder path.")).toBeInTheDocument();
  });

  it("says a folder link works once, and offers nothing past 30 days", () => {
    renderDialog(folderTarget());
    showTab("By link");
    expect(screen.getByText("Works once, for the first person who opens it.")).toBeInTheDocument();
    expect(screen.getByLabelText("Link expires")).toHaveTextContent("7 days");
    fireEvent.click(screen.getByLabelText("Link expires"));
    expect(screen.queryByText("Never expires")).not.toBeInTheDocument();
  });

  it("with folder roles: mints Editor through the folder command", async () => {
    flags.folderRoles = true;
    createFolderInviteMock.mockResolvedValue({
      inviteUrl: "https://x/invite/t#k=e",
      role: "writer",
      expiresInSecs: WEEK,
      maxUses: 1,
    });
    renderDialog(folderTarget());
    showTab("By link");
    choose("Link access", "Editor");
    fireEvent.click(screen.getByRole("button", { name: "Create link" }));
    await waitFor(() =>
      expect(createFolderInviteMock).toHaveBeenCalledWith(
        "team-docs",
        "Clients/ACME",
        expect.objectContaining({ role: "writer" }),
      ),
    );
    expect(createDriveInviteMock).not.toHaveBeenCalled();
  });

  // Manager is a whole-drive role: a folder link offers Viewer and Editor,
  // while the drive's own link offers all three.
  it("with folder roles: offers Viewer and Editor on a folder link, never Manager", async () => {
    flags.folderRoles = true;
    renderDialog(folderTarget());
    showTab("By link");
    fireEvent.click(screen.getByLabelText("Link access"));
    expect(screen.getAllByText("Editor").length).toBeGreaterThan(0);
    expect(screen.queryByRole("option", { name: /Manager/ })).not.toBeInTheDocument();
    expect(screen.queryByText("Manager")).not.toBeInTheDocument();
  });

  it("with folder roles: emails through the email command with the folder", async () => {
    flags.folderRoles = true;
    emailDriveInviteMock.mockResolvedValue({ inviteId: "i1" });
    renderDialog(folderTarget());
    await typeEmail("ada@example.com");
    // No Manager by email on a folder: Manager is not a folder role.
    fireEvent.click(screen.getByLabelText("Invite role"));
    expect(screen.queryByRole("option", { name: /^Manager/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByText("Viewer").at(-1)!);
    fireEvent.click(screen.getByRole("button", { name: "Send invite" }));
    await waitFor(() =>
      expect(emailDriveInviteMock).toHaveBeenCalledWith("team-docs", "ada@example.com", {
        role: "reader",
        target: undefined,
        pathPrefix: "Clients/ACME",
      }),
    );
    expect(createFolderInviteMock).not.toHaveBeenCalled();
    expect(createDriveInviteMock).not.toHaveBeenCalled();
  });

  it("says folder sharing is coming soon, inline in the tab that asked", async () => {
    flags.folderRoles = true;
    createFolderInviteMock.mockRejectedValue(notReady("FOLDER_INVITES_UNAVAILABLE"));
    emailDriveInviteMock.mockRejectedValue(notReady("FOLDER_INVITES_UNAVAILABLE"));
    renderDialog(folderTarget());
    showTab("By link");
    fireEvent.click(screen.getByRole("button", { name: "Create link" }));
    await waitFor(() => expect(tabPanel("By link")).toHaveTextContent("Sharing a single folder is coming soon."));
    expect(tabPanel("By email")).not.toHaveTextContent("Sharing a single folder is coming soon.");

    showTab("By email");
    await typeEmail("ada@example.com");
    fireEvent.click(screen.getByRole("button", { name: "Send invite" }));
    await waitFor(() => expect(tabPanel("By email")).toHaveTextContent("Sharing a single folder is coming soon."));
  });

  it("says folder email is coming soon", async () => {
    flags.folderRoles = true;
    emailDriveInviteMock.mockRejectedValue(notReady("FOLDER_EMAIL_INVITES_UNAVAILABLE"));
    renderDialog(folderTarget());
    await typeEmail("ada@example.com");
    fireEvent.click(screen.getByRole("button", { name: "Send invite" }));
    expect(
      await screen.findByText(
        "Email invites for a single folder are coming soon. For now, copy the invite link and send it yourself.",
      ),
    ).toBeInTheDocument();
  });

  it("offers to send as view only when Editor on a folder is coming soon", async () => {
    flags.folderRoles = true;
    emailDriveInviteMock
      .mockRejectedValueOnce(notReady("FOLDER_EDITOR_INVITES_UNAVAILABLE"))
      .mockResolvedValueOnce({ inviteId: "i2" });
    renderDialog(folderTarget());
    await typeEmail("ada@example.com");
    choose("Invite role", "Editor");
    fireEvent.click(screen.getByRole("button", { name: "Send invite" }));
    expect(
      await screen.findByText("Editor access for a single folder is coming soon. You can share it as view only for now."),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Send as view only" }));
    await waitFor(() => expect(emailDriveInviteMock).toHaveBeenCalledTimes(2));
    expect(emailDriveInviteMock.mock.calls[0][2]).toMatchObject({ role: "writer" });
    expect(emailDriveInviteMock.mock.calls[1][2]).toMatchObject({ role: "reader", pathPrefix: "Clients/ACME" });
    expect(await screen.findByText("Invite sent to ada@example.com")).toBeInTheDocument();
  });

  it("offers to create a view-only link when Editor on a folder is coming soon", async () => {
    flags.folderRoles = true;
    createFolderInviteMock
      .mockRejectedValueOnce(notReady("FOLDER_EDITOR_INVITES_UNAVAILABLE"))
      .mockResolvedValueOnce({ inviteUrl: "https://x/invite/t#k=e", role: "reader", expiresInSecs: WEEK, maxUses: 1 });
    renderDialog(folderTarget());
    showTab("By link");
    choose("Link access", "Editor");
    fireEvent.click(screen.getByRole("button", { name: "Create link" }));
    await screen.findByText(/Editor access for a single folder is coming soon/);
    fireEvent.click(screen.getByRole("button", { name: "Create as view only" }));
    await waitFor(() => expect(createFolderInviteMock).toHaveBeenCalledTimes(2));
    expect(createFolderInviteMock.mock.calls[1][2]).toMatchObject({ role: "reader" });
    expect(createDriveInviteMock).not.toHaveBeenCalled();
    expect(await screen.findByText("Viewer · Expires in 7 days · Single use")).toBeInTheDocument();
  });
});

describe("People with access", () => {
  const withAnn = () =>
    access({
      members: [{ memberSs58: ANN, role: "writer", memberName: "Ann", memberEmail: "ann@example.com", isYou: false }],
    });

  function peopleSection() {
    return screen.getByRole("heading", { name: /People with access/ }).closest("section")!;
  }

  it("shows skeleton rows while the list loads, then the owner as you", async () => {
    let resolve: (a: ShareAccess) => void = () => {};
    listShareAccessMock.mockReturnValue(new Promise<ShareAccess>((r) => (resolve = r)));
    renderDialog();
    expect(screen.getByRole("status", { name: "Loading people with access" })).toBeInTheDocument();
    resolve(access());
    expect(await screen.findByText("(you)")).toBeInTheDocument();
    expect(screen.getByText("Owner")).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Loading people with access" })).not.toBeInTheDocument();
    expect(listShareAccessMock).toHaveBeenCalledWith("team-docs", null, undefined);
  });

  it("asks Rust about exactly the folder for a folder dialog", async () => {
    renderDialog(folderTarget());
    await waitFor(() => expect(listShareAccessMock).toHaveBeenCalledWith("team-docs", "Clients/ACME", undefined));
  });

  it("changes a role only once Rust has, saying Saving meanwhile", async () => {
    listShareAccessMock.mockResolvedValueOnce(withAnn());
    let finish: () => void = () => {};
    changeDriveMemberRoleMock.mockReturnValue(new Promise<void>((r) => (finish = r)));
    const store = renderDialog();
    await screen.findByText("Ann");
    choose("Role for Ann", "Manager");
    await waitFor(() => expect(changeDriveMemberRoleMock).toHaveBeenCalledWith("team-docs", ANN, "manager", undefined));
    // Not shown as done while the server has not answered.
    expect(screen.getByText("Saving…")).toBeInTheDocument();
    expect(screen.getByLabelText("Role for Ann")).toHaveTextContent("Editor");
    expect(screen.getByLabelText("Role for Ann")).toBeDisabled();

    listShareAccessMock.mockResolvedValue(
      access({ members: [{ memberSs58: ANN, role: "manager", memberName: "Ann", isYou: false }] }),
    );
    finish();
    await waitFor(() => expect(screen.getByLabelText("Role for Ann")).toHaveTextContent("Manager"));
    expect(screen.queryByText("Saving…")).not.toBeInTheDocument();
    expect(store.get(driveInvitesVersionAtom)).toBe(1);
  });

  it("leaves a refused role change as it was and says why, inline", async () => {
    listShareAccessMock.mockResolvedValue(withAnn());
    changeDriveMemberRoleMock.mockRejectedValue({ kind: "Validation", message: "Managers cannot promote to Manager." });
    renderDialog();
    await screen.findByText("Ann");
    choose("Role for Ann", "Manager");
    expect(
      await within(peopleSection()).findByText("Couldn't change access for Ann. Managers cannot promote to Manager."),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Role for Ann")).toHaveTextContent("Editor");
    expect(screen.getByLabelText("Role for Ann")).toBeEnabled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("asks before a demotion, since it revokes links too", async () => {
    listShareAccessMock.mockResolvedValue(withAnn());
    changeDriveMemberRoleMock.mockResolvedValue(undefined);
    renderDialog();
    await screen.findByText("Ann");
    choose("Role for Ann", "Viewer");
    expect(await screen.findByText("Make Ann a Viewer?")).toBeInTheDocument();
    expect(changeDriveMemberRoleMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Change role" }));
    await waitFor(() => expect(changeDriveMemberRoleMock).toHaveBeenCalledWith("team-docs", ANN, "reader", undefined));
  });

  it("removes a member only after confirming", async () => {
    listShareAccessMock.mockResolvedValue(withAnn());
    removeDriveMemberMock.mockResolvedValue(undefined);
    renderDialog();
    await screen.findByText("Ann");
    choose("Role for Ann", "Remove access");
    expect(removeDriveMemberMock).not.toHaveBeenCalled();
    listShareAccessMock.mockResolvedValue(access());
    fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
    await waitFor(() => expect(removeDriveMemberMock).toHaveBeenCalledWith("team-docs", ANN, undefined));
    await waitFor(() => expect(screen.queryByText("Ann")).not.toBeInTheDocument());
  });

  it("says Removing while a removal is on the wire, and keeps the row until it is done", async () => {
    listShareAccessMock.mockResolvedValue(withAnn());
    removeDriveMemberMock.mockReturnValue(new Promise(() => {}));
    renderDialog();
    await screen.findByText("Ann");
    choose("Role for Ann", "Remove access");
    fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
    expect(await screen.findByText("Removing…")).toBeInTheDocument();
    expect(screen.getByText("Ann")).toBeInTheDocument();
  });

  it("never offers a role change on your own row", async () => {
    listShareAccessMock.mockResolvedValue(
      access({ ownerSs58: ANN, ownerIsYou: false, members: [{ memberSs58: ME, role: "manager", isYou: true }] }),
    );
    renderDialog({ label: "team-docs", folderName: "team-docs", ownerSs58: ANN, folderHash: "abc" });
    await screen.findByText("(you)");
    expect(screen.queryByLabelText(/Role for/)).not.toBeInTheDocument();
    expect(within(peopleSection()).getByText("Manager")).toBeInTheDocument();
  });

  it("lists folder holders with their role as text, Remove, and how to change access", async () => {
    listShareAccessMock.mockResolvedValue(
      access({
        folderHolders: [
          { memberSs58: ANN, role: "writer", pathPrefix: "Clients/ACME", memberName: "Ann", otherFolderCount: 1 },
        ],
      }),
    );
    removeDriveMemberMock.mockResolvedValue(undefined);
    renderDialog(folderTarget());
    await screen.findByText("Ann");
    expect(within(peopleSection()).getByText("Editor")).toBeInTheDocument();
    expect(screen.queryByLabelText("Role for Ann")).not.toBeInTheDocument();
    expect(
      screen.getByText("To change someone’s access to this folder, remove them and invite them again."),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove Ann" }));
    expect(await screen.findByText("They also lose any other folders on this drive shared with them.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(removeDriveMemberMock).toHaveBeenCalledWith("team-docs", ANN, undefined));
  });

  it("shows pending emailed invites, with Approve only on the one that needs it", async () => {
    listShareAccessMock.mockResolvedValue(
      access({
        pendingInvites: [mailed("i1", "sent@example.com", "sent"), mailed("i2", "opened@example.com", "awaiting_seal")],
      }),
    );
    approveEmailInviteMock.mockResolvedValue({ status: "sealed" });
    revokeDriveInviteMock.mockResolvedValue(undefined);
    renderDialog();
    await screen.findByText("sent@example.com");
    expect(screen.getByText("Invite sent · expires in 7 days")).toBeInTheDocument();
    expect(screen.getByText("Opened · they join while the app is open · expires in 7 days")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Approve" })).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(approveEmailInviteMock).toHaveBeenCalledWith("team-docs", "i2", undefined, { requesterSs58: REQUESTER, fingerprint: FINGERPRINT, approveAnyway: false }));

    fireEvent.click(screen.getByRole("button", { name: "Cancel invite to sent@example.com" }));
    confirmCancelInvite();
    await waitFor(() => expect(revokeDriveInviteMock).toHaveBeenCalledWith("team-docs", "i1", undefined));
  });

  it("shows the requester's full address and key fingerprint where Approve is offered", async () => {
    listShareAccessMock.mockResolvedValue(
      access({
        pendingInvites: [
          {
            ...mailed("i2", "opened@example.com", "awaiting_seal"),
            requesterSs58: REQUESTER,
            requesterKeyFingerprint: "1a2b 3c4d 5e6f 7a8b",
            sealState: "needs-approval",
            approval: { approvable: true, needsAcknowledgement: false, stage: "Opened · needs your approval" },
          },
        ],
      }),
    );
    approveEmailInviteMock.mockResolvedValue({ status: "sealed" });
    renderDialog();
    expect(await screen.findByTestId("requester-account")).toHaveTextContent(REQUESTER);
    expect(screen.getByTestId("requester-key-fingerprint")).toHaveTextContent("Key 1a2b 3c4d 5e6f 7a8b");
    // A checked key: one click.
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(approveEmailInviteMock).toHaveBeenCalledWith("team-docs", "i2", undefined, { requesterSs58: REQUESTER, fingerprint: FINGERPRINT, approveAnyway: false }));
  });

  it.each([
    ["waiting-for-key", "Key not confirmed: their app hasn't signed this key."],
    ["key-changed", "Key changed: this isn't the account or key."],
    ["unknown", "Key not checked: this computer couldn't check it just now."],
  ] as const)("asks for Approve anyway on a %s row, in Rust's words", async (sealState, note) => {
    listShareAccessMock.mockResolvedValue(
      access({
        pendingInvites: [
          {
            ...mailed("i2", "opened@example.com", "awaiting_seal"),
            requesterSs58: REQUESTER,
            requesterKeyFingerprint: "1a2b 3c4d 5e6f 7a8b",
            sealState,
            approval: {
              approvable: true,
              needsAcknowledgement: true,
              stage: "Opened · needs your approval",
              note,
              acknowledgeDetail: `Why. Only continue if they confirm their account is ${REQUESTER} and their key is 1a2b 3c4d 5e6f 7a8b.`,
            },
          },
        ],
      }),
    );
    approveEmailInviteMock.mockResolvedValue({ status: "sealed" });
    renderDialog();
    expect(await screen.findByTestId("approval-note")).toHaveTextContent(note);
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    // Nothing is sealed on the first click.
    expect(approveEmailInviteMock).not.toHaveBeenCalled();
    expect(await screen.findByText("Approve anyway?")).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`account is ${REQUESTER} and their key is 1a2b 3c4d 5e6f 7a8b`))).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Approve anyway" }));
    await waitFor(() =>
      expect(approveEmailInviteMock).toHaveBeenCalledWith("team-docs", "i2", undefined, { requesterSs58: REQUESTER, fingerprint: FINGERPRINT, approveAnyway: true }),
    );
  });

  it("says why an opened row with no address or key to show can't be approved", async () => {
    const why = "Their account or key isn't available to check, so this can't be approved. Cancel it and invite them again.";
    listShareAccessMock.mockResolvedValue(
      access({
        pendingInvites: [
          {
            ...mailed("i2", "opened@example.com", "awaiting_seal"),
            requesterSs58: undefined,
            requesterKeyFingerprint: undefined,
            approval: { approvable: false, needsAcknowledgement: false, stage: "Opened · can't be approved", note: why },
          },
        ],
      }),
    );
    renderDialog();
    await screen.findByText("opened@example.com");
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    expect(screen.getByTestId("approval-note")).toHaveTextContent(why);
    expect(screen.getByText(/^Opened · can't be approved/)).toBeInTheDocument();
  });

  it("offers no Approve when Rust says the row is not approvable, whatever it shows", async () => {
    listShareAccessMock.mockResolvedValue(
      access({
        pendingInvites: [
          {
            ...mailed("i2", "opened@example.com", "awaiting_seal"),
            approval: { approvable: false, needsAcknowledgement: false, stage: "Opened · can't be approved", note: "Nope." },
          },
        ],
      }),
    );
    renderDialog();
    await screen.findByText("opened@example.com");
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
  });

  it("never offers Approve on a row listed for another drive or folder", async () => {
    listShareAccessMock.mockResolvedValue(
      access({
        pendingInvites: [
          {
            ...mailed("i2", "opened@example.com", "awaiting_seal"),
            requesterSs58: REQUESTER,
            sealState: "scope-mismatch",
            approval: {
              approvable: false,
              needsAcknowledgement: false,
              stage: "Opened · can't be approved",
              note: "Listed for a different drive or folder than it was sent for. Cancel it and invite them again.",
            },
          },
        ],
      }),
    );
    renderDialog();
    await screen.findByText("opened@example.com");
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    expect(screen.getByText(/Listed for a different drive or folder/)).toBeInTheDocument();
  });

  it("reads the list again when the app delivers an invitation's key on its own", async () => {
    listShareAccessMock.mockResolvedValue(
      access({ pendingInvites: [mailed("i2", "opened@example.com", "awaiting_seal")] }),
    );
    const store = renderDialog();
    await screen.findByText("Opened · they join while the app is open · expires in 7 days");
    const reads = listShareAccessMock.mock.calls.length;

    listShareAccessMock.mockResolvedValue(access({ pendingInvites: [mailed("i2", "opened@example.com", "sealed")] }));
    act(() => store.set(inviteKeyDeliveredVersionAtom, (n) => n + 1));

    expect(await screen.findByText("Approved, not joined yet · expires in 7 days")).toBeInTheDocument();
    expect(listShareAccessMock.mock.calls.length).toBe(reads + 1);
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
  });

  it("keeps a pending invite when cancelling it fails", async () => {
    listShareAccessMock.mockResolvedValue(access({ pendingInvites: [mailed("i1", "sent@example.com", "sent")] }));
    revokeDriveInviteMock.mockRejectedValue({ kind: "Hcfs", message: "server exploded" });
    renderDialog();
    fireEvent.click(await screen.findByRole("button", { name: "Cancel invite to sent@example.com" }));
    confirmCancelInvite();
    expect(await screen.findByText("Couldn't change access for sent@example.com. server exploded")).toBeInTheDocument();
    expect(screen.getByText("sent@example.com")).toBeInTheDocument();
  });

  it("cuts a long name short beside a role slot of fixed width", async () => {
    const long = "Srinivasa Ramanujan Aiyangar Venkataraghavan";
    listShareAccessMock.mockResolvedValue(
      access({ members: [{ memberSs58: "5Long", memberName: long, memberEmail: "sr@example.com", role: "writer", isYou: false }] }),
    );
    renderDialog();
    const name = await screen.findByText(long);
    // Shortened in the middle to the column's width, never cut at its end.
    const line = name.closest("[data-middle-truncate]");
    expect(line).not.toBeNull();
    expect(line).not.toHaveClass("truncate");
    expect(name.closest(".flex-1")).toHaveClass("min-w-0", "overflow-hidden");
    const email = screen.getByText("sr@example.com").closest("[data-middle-truncate]");
    expect(email).toHaveAttribute("title", "sr@example.com");
    expect(email).not.toHaveClass("truncate");
    expect(screen.getByLabelText(`Role for ${long}`).closest("span.shrink-0")).toHaveClass("w-[98px]");
  });

  it("shows six rows at most, the last one leading to Manage access", async () => {
    listShareAccessMock.mockResolvedValue(
      access({
        members: Array.from({ length: 6 }, (_, i) => ({
          memberSs58: `5M${i}`,
          memberName: `Person ${i}`,
          role: "reader",
          isYou: false,
        })),
      }),
    );
    const store = renderDialog();
    await screen.findByText("Person 0");
    // Owner + 4 people + the "more" row = 6 rows.
    expect(screen.getByText("Person 3")).toBeInTheDocument();
    expect(screen.queryByText("Person 4")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "+2 more · Manage access" }));
    // Straight to the full list of people: they are what the row stood for.
    expect(store.get(shareDriveModalAtom)).toMatchObject({ label: "team-docs", openOn: "people" });
    expect(store.get(shareDialogAtom)).toBeNull();
  });

  it("lists you right after the owner", async () => {
    listShareAccessMock.mockResolvedValue(
      access({
        ownerSs58: ANN,
        ownerIsYou: false,
        members: [
          { memberSs58: "5Other", memberName: "Other", role: "reader", isYou: false },
          { memberSs58: ME, memberName: "Me", role: "manager", isYou: true },
        ],
      }),
    );
    renderDialog();
    await screen.findByText("Me");
    const rows = within(peopleSection()).getAllByRole("listitem").map((li) => li.textContent ?? "");
    expect(rows[1]).toContain("Me");
    expect(rows[2]).toContain("Other");
  });

  it("lists a new invitation as pending once it is sent", async () => {
    emailDriveInviteMock.mockResolvedValue({ inviteId: "i9" });
    renderDialog();
    await screen.findByText("(you)");
    listShareAccessMock.mockResolvedValue(access({ pendingInvites: [mailed("i9", "ada@example.com", "sent")] }));
    await typeEmail("ada@example.com");
    fireEvent.click(screen.getByRole("button", { name: "Send invite" }));
    expect(await within(peopleSection()).findByText("ada@example.com")).toBeInTheDocument();
  });

  it("opens the manage panel for the same folder and closes the dialog", async () => {
    const store = renderDialog(folderTarget());
    fireEvent.click(screen.getByRole("button", { name: "Manage access" }));
    expect(store.get(shareDialogAtom)).toBeNull();
    expect(store.get(shareDriveModalAtom)).toEqual({
      label: "team-docs",
      folderName: "team-docs",
      ownerSs58: undefined,
      folderHash: undefined,
      pathPrefix: "Clients/ACME",
    });
  });

  it("opens the drive's panel from a drive dialog, with no folder", async () => {
    const store = renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "Manage access" }));
    const opened = store.get(shareDriveModalAtom);
    expect(opened).toMatchObject({ label: "team-docs" });
    expect(opened && "pathPrefix" in opened).toBe(false);
  });

  it("says a server without shared drives is not ready, and never shows a toast", async () => {
    listShareAccessMock.mockRejectedValue(notReady("SHARED_DRIVES_UNAVAILABLE"));
    renderDialog();
    expect(await within(peopleSection()).findByText("Shared drives aren't available on your server yet.")).toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
  });
});

// Removing someone asked in a second dialog stacked over this one. It asks in
// the row now: one dialog on screen at a time, whatever is being confirmed.
// A whole-drive Manager on somebody else's drive: the dialog manages it
// through the owner (`ownerSs58` + `folderHash` on every call), and the
// owner's plan decides, never this account's. A Viewer or an Editor sees
// People with access alone, read only.
describe("a drive somebody else owns", () => {
  const OWNER = "5OwnerCccccccccccccccccccccccccccccccccccccccccccc";
  const drive = { label: "team-docs", folderName: "team-docs", ownerSs58: OWNER, folderHash: "abc" };
  const membership = (role: string) => ({
    ownerSs58: OWNER,
    ownerName: "Olive",
    folderHash: "abc",
    displayLabel: "team-docs",
    role,
    createdAt: "t",
    syncedLocally: false,
    localLabel: null,
  });
  const theirs = (role: string, canManage: boolean) =>
    access({
      ownerSs58: OWNER,
      ownerIsYou: false,
      canManage,
      members: [
        { memberSs58: ME, memberName: "Me", role, isYou: true },
        { memberSs58: ANN, memberName: "Ann", role: "writer", isYou: false },
      ],
    });

  it("lets a Manager invite, change roles and make links, through the owner", async () => {
    listMyDriveMembershipsMock.mockResolvedValue([membership("manager")]);
    listShareAccessMock.mockResolvedValue(theirs("manager", true));
    changeDriveMemberRoleMock.mockResolvedValue(undefined);
    createDriveInviteMock.mockResolvedValue({ inviteUrl: "https://x/invite/t#k=e", inviteId: "i", role: "manager", expiresInSecs: 86400, maxUses: 1 });
    renderDialog(drive);
    await screen.findByText("Ann");
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["By email", "By link"]);
    // Their own row stays text; Ann's has the three drive roles.
    expect(screen.queryByLabelText("Role for Me")).not.toBeInTheDocument();
    choose("Role for Ann", "Manager");
    await waitFor(() =>
      expect(changeDriveMemberRoleMock).toHaveBeenCalledWith("team-docs", ANN, "manager", { ownerSs58: OWNER, folderHash: "abc" }),
    );
    showTab("By link");
    choose("Link access", "Manager");
    expect(screen.getByText(/Works once and expires within 24 hours/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Create link" }));
    await waitFor(() =>
      expect(createDriveInviteMock).toHaveBeenCalledWith("team-docs", {
        expiresInSecs: 86400,
        role: "manager",
        target: { ownerSs58: OWNER, folderHash: "abc" },
      }),
    );
  });

  it("never shows a Manager this account's upgrade card: the owner's plan decides", async () => {
    plan.included = false;
    listMyDriveMembershipsMock.mockResolvedValue([membership("manager")]);
    listShareAccessMock.mockResolvedValue(theirs("manager", true));
    renderDialog(drive);
    await screen.findByText("Ann");
    expect(screen.queryByText(UPGRADE_TITLE)).not.toBeInTheDocument();
    expect(screen.getByRole("tablist", { name: "How to share" })).toBeInTheDocument();
  });

  it("still shows the card when the server says the owner's plan has no sharing", async () => {
    listMyDriveMembershipsMock.mockResolvedValue([membership("manager")]);
    listShareAccessMock.mockResolvedValue(theirs("manager", true));
    createDriveInviteMock.mockRejectedValue(notReady("SHARED_DRIVES_NOT_ENTITLED"));
    renderDialog(drive, "link");
    await screen.findByText("Ann");
    fireEvent.click(screen.getByRole("button", { name: "Create link" }));
    expect(await screen.findByText(UPGRADE_TITLE)).toBeInTheDocument();
  });

  it.each(["writer", "reader"])("shows a %s who has access, read only, and nothing to add with", async (role) => {
    listMyDriveMembershipsMock.mockResolvedValue([membership(role)]);
    listShareAccessMock.mockResolvedValue(theirs(role, false));
    renderDialog(drive);
    await screen.findByText("Ann");
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Email address")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Role for Ann")).not.toBeInTheDocument();
    expect(screen.queryByText(UPGRADE_TITLE)).not.toBeInTheDocument();
  });
});

describe("asking in the row, never in a second dialog", () => {
  const BO = "5BoCccccccccccccccccccccccccccccccccccccccccccccc";
  const annAndBo = () =>
    access({
      members: [
        { memberSs58: ANN, role: "writer", memberName: "Ann", isYou: false },
        { memberSs58: BO, role: "writer", memberName: "Bo", isYou: false },
      ],
    });
  const holderAccess = (otherFolderCount: number) =>
    access({
      folderHolders: [{ memberSs58: ANN, role: "reader", pathPrefix: "Clients/ACME", memberName: "Ann", otherFolderCount }],
    });

  it("shows Remove's question in the row, with only the Share dialog on screen", async () => {
    listShareAccessMock.mockResolvedValue(annAndBo());
    renderDialog();
    await screen.findByText("Ann");
    choose("Role for Ann", "Remove access");
    const question = await screen.findByRole("group", { name: "Remove Ann's access to this drive?" });
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(screen.getByRole("dialog")).toContainElement(question);
    const remove = within(question).getByRole("button", { name: "Remove" });
    await waitFor(() => expect(remove).toHaveFocus());
    expect(within(question).getByRole("button", { name: "Cancel" })).toBeInTheDocument();
    expect(removeDriveMemberMock).not.toHaveBeenCalled();
  });

  it("puts the row back on Cancel, with focus on its role select", async () => {
    listShareAccessMock.mockResolvedValue(annAndBo());
    renderDialog();
    await screen.findByText("Ann");
    choose("Role for Ann", "Remove access");
    const question = await screen.findByRole("group", { name: "Remove Ann's access to this drive?" });
    fireEvent.click(within(question).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("group", { name: /Remove Ann/ })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText("Role for Ann")).toHaveFocus());
    expect(removeDriveMemberMock).not.toHaveBeenCalled();
  });

  it("puts the row back on Escape and keeps the dialog open", async () => {
    listShareAccessMock.mockResolvedValue(annAndBo());
    const store = renderDialog();
    await screen.findByText("Ann");
    choose("Role for Ann", "Remove access");
    const question = await screen.findByRole("group", { name: "Remove Ann's access to this drive?" });
    const remove = within(question).getByRole("button", { name: "Remove" });
    await waitFor(() => expect(remove).toHaveFocus());
    fireEvent.keyDown(remove, { key: "Escape" });
    expect(screen.queryByRole("group", { name: /Remove Ann/ })).not.toBeInTheDocument();
    expect(store.get(shareDialogAtom)).not.toBeNull();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(removeDriveMemberMock).not.toHaveBeenCalled();
  });

  it("removes once confirmed, saying Removing in the row", async () => {
    listShareAccessMock.mockResolvedValue(annAndBo());
    removeDriveMemberMock.mockReturnValue(new Promise(() => {}));
    renderDialog();
    await screen.findByText("Ann");
    choose("Role for Ann", "Remove access");
    const question = await screen.findByRole("group", { name: "Remove Ann's access to this drive?" });
    fireEvent.click(within(question).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(removeDriveMemberMock).toHaveBeenCalledWith("team-docs", ANN, undefined));
    expect(await screen.findByText("Removing…")).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: /Remove Ann/ })).not.toBeInTheDocument();
  });

  it("asks in one row at a time", async () => {
    listShareAccessMock.mockResolvedValue(annAndBo());
    renderDialog();
    await screen.findByText("Bo");
    choose("Role for Ann", "Remove access");
    await screen.findByRole("group", { name: "Remove Ann's access to this drive?" });
    choose("Role for Bo", "Remove access");
    expect(await screen.findByRole("group", { name: "Remove Bo's access to this drive?" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: /Remove Ann/ })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Role for Ann")).toBeInTheDocument();
  });

  it("asks about this folder for a folder holder, and says so when they lose other folders too", async () => {
    listShareAccessMock.mockResolvedValue(holderAccess(2));
    renderDialog(folderTarget());
    fireEvent.click(await screen.findByRole("button", { name: "Remove Ann" }));
    const question = screen.getByRole("group", { name: "Remove Ann's access to this folder?" });
    expect(within(question).getByText("They also lose any other folders on this drive shared with them.")).toBeInTheDocument();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
  });

  it("says nothing about other folders when this is the only one they hold", async () => {
    listShareAccessMock.mockResolvedValue(holderAccess(0));
    renderDialog(folderTarget());
    fireEvent.click(await screen.findByRole("button", { name: "Remove Ann" }));
    expect(screen.getByRole("group", { name: "Remove Ann's access to this folder?" })).toBeInTheDocument();
    expect(screen.queryByText(/also lose/)).not.toBeInTheDocument();
  });

  it("asks before cancelling an invitation, and Cancel keeps it", async () => {
    listShareAccessMock.mockResolvedValue(access({ pendingInvites: [mailed("i1", "sent@example.com", "sent")] }));
    renderDialog();
    fireEvent.click(await screen.findByRole("button", { name: "Cancel invite to sent@example.com" }));
    const question = screen.getByRole("group", { name: "Cancel this invite?" });
    fireEvent.click(within(question).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("group", { name: "Cancel this invite?" })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Cancel invite to sent@example.com" })).toHaveFocus());
    expect(revokeDriveInviteMock).not.toHaveBeenCalled();
  });

  it("asks a demotion in the row too", async () => {
    listShareAccessMock.mockResolvedValue(annAndBo());
    renderDialog();
    await screen.findByText("Ann");
    choose("Role for Ann", "Viewer");
    const question = await screen.findByRole("group", { name: "Make Ann a Viewer?" });
    expect(within(question).getByRole("button", { name: "Change role" })).toBeInTheDocument();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
  });
});

// The right column ends flush with the section's right edge, under "Manage
// access": the role slot's contents sit at its right end, and a folder
// holder's Remove, red text like the console's, comes after the role, last.
describe("People with access lines up on the right", () => {
  it("ends the owner's role, a member's select and a holder's Remove at the right edge", async () => {
    listShareAccessMock.mockResolvedValue(
      access({
        members: [{ memberSs58: "5Bo", role: "writer", memberName: "Bo", isYou: false }],
        folderHolders: [{ memberSs58: ANN, role: "reader", pathPrefix: "Clients/ACME", memberName: "Ann", otherFolderCount: 0 }],
      }),
    );
    renderDialog(folderTarget());
    const remove = await screen.findByRole("button", { name: "Remove Ann" });

    const ownerSlot = screen.getByText("Owner").parentElement!;
    expect(ownerSlot).toHaveClass("w-[98px]", "justify-end");
    expect(screen.getByText("Owner")).toHaveClass("text-right");
    expect(screen.getByText("Owner")).not.toHaveClass("pl-2.5");

    const select = screen.getByLabelText("Role for Bo");
    const selectSlot = select.closest("span.shrink-0")!;
    expect(selectSlot).toHaveClass("justify-end");
    // The quiet select is pulled right by its own padding, so its chevron
    // ends where the plain-text roles end.
    expect(select.parentElement).toHaveClass("w-auto", "-mr-2.5");

    // A holder's row: the role in the shared slot, then Remove, last.
    const row = remove.parentElement!;
    expect(row.lastElementChild).toBe(remove);
    expect(remove.previousElementSibling).toHaveClass("w-[98px]", "justify-end");
    expect(remove).toHaveClass("text-error-70");
    expect(remove.className).not.toMatch(/(^|\s)border(\s|$)|rounded/);
  });
});

// One sitting with two opened invitations, as Rust describes them: one a
// checked key sent from elsewhere (one click), one whose key changed after
// it was delivered ("Approve anyway"). Every step is drawn from the row's
// `approval` and the list Rust sends back after each change.
describe("approving opened invitations, step by step", () => {
  const CHANGED_FP = "9f8e 7d6c 5b4a 3928";
  const KEY_CHANGED_NOTE = "Key changed: this isn't the account or key this invitation was delivered to or trusted for before.";
  const DETAIL = `This is a different account or key than before. Only continue if they confirm their account is ${REQUESTER} and their key is ${CHANGED_FP}.`;
  const REFUSED =
    "This person's key changed since you last looked. Refresh the list, check their address and key with them, and approve again.";

  const checked = (): DriveInviteInfo => ({
    ...mailed("web1", "ada@example.com", "awaiting_seal"),
    sealState: "needs-approval",
    approval: { approvable: true, needsAcknowledgement: false, stage: "Opened · needs your approval" },
  });
  const changed = (): DriveInviteInfo => ({
    ...mailed("inv2", "bo@example.com", "awaiting_seal"),
    requesterKeyFingerprint: CHANGED_FP,
    sealState: "key-changed",
    approval: {
      approvable: true,
      needsAcknowledgement: true,
      stage: "Opened · needs your approval",
      note: KEY_CHANGED_NOTE,
      acknowledgeDetail: DETAIL,
    },
  });
  const rowOf = (email: string) => screen.getByText(email).closest("[aria-busy], div[tabindex='-1']") as HTMLElement;

  it("approves the checked key in one click and the changed one only through Approve anyway", async () => {
    listShareAccessMock.mockResolvedValue(access({ pendingInvites: [checked(), changed()] }));
    renderDialog();

    // Both rows show who would receive the key, from Rust.
    await screen.findByText("ada@example.com");
    expect(screen.getAllByTestId("requester-account").map((n) => n.textContent)).toEqual([REQUESTER, REQUESTER]);
    expect(screen.getAllByTestId("requester-key-fingerprint").map((n) => n.textContent)).toEqual([
      `Key ${FINGERPRINT}`,
      `Key ${CHANGED_FP}`,
    ]);
    expect(screen.getAllByText(/^Opened · needs your approval/)).toHaveLength(2);
    expect(screen.getByTestId("approval-note")).toHaveTextContent(KEY_CHANGED_NOTE);

    // 1. The checked key: one click, then the list Rust sends back.
    approveEmailInviteMock.mockResolvedValueOnce({ status: "sealed" });
    listShareAccessMock.mockResolvedValue(
      access({ pendingInvites: [mailed("web1", "ada@example.com", "sealed"), changed()] }),
    );
    fireEvent.click(within(rowOf("ada@example.com")).getByRole("button", { name: "Approve" }));
    await waitFor(() =>
      expect(approveEmailInviteMock).toHaveBeenCalledWith("team-docs", "web1", undefined, {
        requesterSs58: REQUESTER,
        fingerprint: FINGERPRINT,
        approveAnyway: false,
      }),
    );
    expect(await screen.findByText("Approved, not joined yet · expires in 7 days")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Approve" })).toHaveLength(1);

    // 2. The changed key: Approve asks first, in Rust's words, and seals
    // nothing until the answer.
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(await screen.findByText("Approve anyway?")).toBeInTheDocument();
    expect(screen.getByText(DETAIL)).toBeInTheDocument();
    expect(approveEmailInviteMock).toHaveBeenCalledTimes(1);

    // Rust refuses (the key moved again since the list was read): the row
    // stays, with the reason under it.
    approveEmailInviteMock.mockRejectedValueOnce({ kind: "Validation", message: REFUSED });
    fireEvent.click(screen.getByRole("button", { name: "Approve anyway" }));
    expect(await screen.findByText(new RegExp(REFUSED.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))).toBeInTheDocument();
    expect(approveEmailInviteMock).toHaveBeenLastCalledWith("team-docs", "inv2", undefined, {
      requesterSs58: REQUESTER,
      fingerprint: CHANGED_FP,
      approveAnyway: true,
    });
    expect(screen.getByRole("button", { name: "Approve" })).toBeInTheDocument();

    // Asked again, Rust seals it, and nothing is left to approve.
    approveEmailInviteMock.mockResolvedValueOnce({ status: "sealed" });
    listShareAccessMock.mockResolvedValue(
      access({
        pendingInvites: [mailed("web1", "ada@example.com", "sealed"), mailed("inv2", "bo@example.com", "sealed")],
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    fireEvent.click(await screen.findByRole("button", { name: "Approve anyway" }));
    await waitFor(() => expect(screen.getAllByText("Approved, not joined yet · expires in 7 days")).toHaveLength(2));
    expect(approveEmailInviteMock).toHaveBeenCalledTimes(3);
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("approval-note")).not.toBeInTheDocument();
  });
});
