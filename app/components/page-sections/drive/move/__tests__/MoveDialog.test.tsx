import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import MoveDialog from "../MoveDialog";
import type { MoveTarget } from "../DriveMoveProvider";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  notifyFilesMutated: vi.fn(),
  // Folder listings by drive-relative path.
  listings: {} as Record<string, string[]>,
  // Why the folders could not be listed.
  listingError: null as unknown,
  refreshListing: vi.fn(),
  // What the last listing was asked for.
  lastListing: null as null | { label: string; remote: boolean; subfolder: string | null },
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({}) }));
vi.mock("@/app/lib/wallet-auth-context", () => ({
  useWalletAuth: () => ({ polkadotAddress: "5Account" }),
}));
vi.mock("@/app/lib/utils/fileMutationEvents", () => ({
  notifyFilesMutated: mocks.notifyFilesMutated,
}));
vi.mock("@/app/lib/hooks/use-nested-folder-listing", () => ({
  useNestedFolderListing: ({ subfolder, label, remote }: { subfolder: string | null; label: string; remote: boolean }) => (
    (mocks.lastListing = { label, remote, subfolder }), {
    data: (mocks.listings[subfolder ?? ""] ?? []).map(
      (name) => ({ name, actualFileName: name, isFolder: true }) as FormattedUserFile,
    ),
    isLoading: false,
    isRefreshing: false,
    error: mocks.listingError,
    refresh: mocks.refreshListing,
    hasMore: false,
    isLoadingMore: false,
    loadMore: vi.fn(),
  }),
}));

const target: MoveTarget = {
  label: "Main",
  remote: false,
  parentPath: "",
  driveName: "My Drive",
  syncPath: "/Users/me/Hippius",
  readOnlyReason: null,
};

// Moving a file that sits in Docs, so the drive's top is a real destination.
const items = [{ path: "Docs/report.pdf", isFolder: false, name: "report.pdf" }];

function renderDialog(overrides: Partial<React.ComponentProps<typeof MoveDialog>> = {}) {
  const onClose = vi.fn();
  const onMove = vi.fn();
  render(<MoveDialog items={items} target={target} onClose={onClose} onMove={onMove} {...overrides} />);
  return { onClose, onMove };
}

const nameField = () => screen.getByRole("textbox", { name: "New folder name" });

describe("MoveDialog folders that could not be listed", () => {
  it("says so with Try again, and never that there are none", () => {
    mocks.listings = {};
    mocks.listingError = new Error("offline");
    renderDialog();
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load the folders here.");
    expect(screen.queryByText("No folders here")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(mocks.refreshListing).toHaveBeenCalledTimes(1);
    mocks.listingError = null;
  });
});

describe("MoveDialog new folder", () => {
  beforeEach(() => {
    mocks.invoke.mockReset();
    mocks.notifyFilesMutated.mockReset().mockResolvedValue(undefined);
    mocks.listings = { "": ["Docs", "Photos"], Photos: [] };
  });

  it("names the destination on the primary button", () => {
    renderDialog();
    expect(screen.getByRole("button", { name: "Move to My Drive" })).toBeEnabled();
  });

  it("closes on Cancel without moving", () => {
    const { onClose, onMove } = renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onMove).not.toHaveBeenCalled();
  });

  it("goes back up one folder, and offers no Back at the top of the drive", () => {
    mocks.listings = { "": ["Photos"], Photos: ["2024"], "Photos/2024": [] };
    renderDialog();
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Photos" }));
    fireEvent.click(screen.getByRole("button", { name: "2024" }));
    expect(screen.getByRole("button", { name: "Move to 2024" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("button", { name: "Move to Photos" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("button", { name: "Move to My Drive" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
  });

  it("gives New folder its own colour in both themes", () => {
    // A ghost button took its colour from the card, which in dark mode left
    // New folder near-invisible. It is a link button, in the accent text
    // whose Drive token switches with the theme.
    renderDialog();
    const newFolder = screen.getByRole("button", { name: "New folder" });
    expect(newFolder.className).toMatch(/(^|\s)text-drive-accent-link(\s|$)/);
  });

  it("switches the footer to Cancel and Create folder while naming", () => {
    renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "New folder" }));

    expect(nameField()).toHaveFocus();
    expect(screen.queryByRole("button", { name: /^Move to/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "New folder" })).toBeNull();
    // Nothing typed (or only spaces): nothing to create yet.
    const create = screen.getByRole("button", { name: "Create folder" });
    expect(create).toBeDisabled();
    fireEvent.change(nameField(), { target: { value: "   " } });
    expect(create).toBeDisabled();
    fireEvent.change(nameField(), { target: { value: "Invoices" } });
    expect(create).toBeEnabled();
  });

  it("Cancel leaves naming and keeps the dialog open", () => {
    const { onClose } = renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "New folder" }));
    fireEvent.change(nameField(), { target: { value: "Invoices" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("textbox", { name: "New folder name" })).toBeNull();
    expect(screen.getByRole("button", { name: "Move to My Drive" })).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it("Escape while naming leaves naming only; the next Escape closes", () => {
    const { onClose } = renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "New folder" }));
    fireEvent.keyDown(nameField(), { key: "Escape" });

    expect(screen.queryByRole("textbox", { name: "New folder name" })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(screen.getByRole("button", { name: "Move to My Drive" }), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("creates the folder, opens it, and offers to move there", async () => {
    let finish: (value: string) => void = () => {};
    mocks.invoke.mockImplementation(() => new Promise<string>((resolve) => (finish = resolve)));
    const { onMove } = renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "New folder" }));
    fireEvent.change(nameField(), { target: { value: "  Invoices " } });
    fireEvent.click(screen.getByRole("button", { name: "Create folder" }));

    // The trimmed name, at the drive's top (the folder the picker shows).
    expect(mocks.invoke).toHaveBeenCalledWith(
      "create_sync_folder",
      expect.objectContaining({ accountId: "5Account", label: "Main", parentPath: null, name: "Invoices" }),
    );
    // Busy while Rust works: no second create, no Cancel.
    expect(screen.getByRole("button", { name: /Create folder/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(nameField()).toBeDisabled();

    await act(async () => finish("Invoices"));

    const moveHere = await screen.findByRole("button", { name: "Move to Invoices" });
    expect(screen.queryByRole("textbox", { name: "New folder name" })).toBeNull();
    expect(screen.getByRole("navigation", { name: "Folder" })).toHaveTextContent("My DriveInvoices");
    expect(mocks.notifyFilesMutated).toHaveBeenCalled();
    fireEvent.click(moveHere);
    expect(onMove).toHaveBeenCalledWith("Invoices", "Invoices", null);
  });

  it("Enter creates, the same as the button", async () => {
    mocks.invoke.mockResolvedValue("Photos/2024");
    renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "Photos" }));
    fireEvent.click(screen.getByRole("button", { name: "New folder" }));
    fireEvent.change(nameField(), { target: { value: "2024" } });
    fireEvent.keyDown(nameField(), { key: "Enter" });

    expect(mocks.invoke).toHaveBeenCalledWith(
      "create_sync_folder",
      expect.objectContaining({ parentPath: "Photos", name: "2024" }),
    );
    expect(await screen.findByRole("button", { name: "Move to 2024" })).toBeEnabled();
  });

  it("says a name that is already here, and will not create it", () => {
    renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "New folder" }));
    fireEvent.change(nameField(), { target: { value: "Docs" } });

    expect(screen.getByRole("alert")).toHaveTextContent('"Docs" already exists here.');
    expect(nameField()).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("button", { name: "Create folder" })).toBeDisabled();
    fireEvent.keyDown(nameField(), { key: "Enter" });
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it("shows Rust's refusal inline and stays in naming", async () => {
    mocks.invoke.mockRejectedValue({ kind: "Validation", message: "A folder name cannot contain a slash." });
    const { onClose } = renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "New folder" }));
    fireEvent.change(nameField(), { target: { value: "a/b" } });
    fireEvent.click(screen.getByRole("button", { name: "Create folder" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("A folder name cannot contain a slash.");
    expect(nameField()).toBeEnabled();
    expect(screen.getByRole("button", { name: "Create folder" })).toBeEnabled();
    expect(onClose).not.toHaveBeenCalled();
    // Editing the name clears the old answer.
    fireEvent.change(nameField(), { target: { value: "ab" } });
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("creates a browsed drive's folder through the remote command", async () => {
    mocks.invoke.mockResolvedValue("Invoices");
    renderDialog({ target: { ...target, remote: true, syncPath: null } });
    fireEvent.click(screen.getByRole("button", { name: "New folder" }));
    fireEvent.change(nameField(), { target: { value: "Invoices" } });
    fireEvent.click(screen.getByRole("button", { name: "Create folder" }));
    expect(mocks.invoke).toHaveBeenCalledWith("create_remote_folder", expect.objectContaining({ name: "Invoices" }));
    expect(await screen.findByRole("button", { name: "Move to Invoices" })).toBeInTheDocument();
  });
});

describe("MoveDialog drive picker", () => {
  const team = { label: "shared:5Owner~abc", name: "Team", remote: true, syncPath: null, shared: true };
  const photos = { label: "Photos", name: "Photos drive", remote: false, syncPath: "/Users/me/Photos", shared: false };

  beforeEach(() => {
    mocks.invoke.mockReset();
    mocks.listings = { "": ["Docs"], Docs: [] };
  });

  it("is hidden while the server does not move between drives", () => {
    renderDialog({ destinations: null });
    expect(screen.queryByRole("button", { name: /^Drive:/ })).toBeNull();
  });

  it("is hidden when no other drive can take the move", () => {
    renderDialog({ destinations: [{ ...photos, label: "Main" }] });
    expect(screen.queryByRole("button", { name: /^Drive:/ })).toBeNull();
  });

  it("opens another drive at its top level and moves there with that drive", async () => {
    const { onMove } = renderDialog({ destinations: [team, photos], target: { ...target, parentPath: "Docs" } });
    expect(mocks.lastListing).toEqual({ label: "Main", remote: false, subfolder: "Docs" });

    const picker = screen.getByRole("button", { name: "Drive: My Drive" });
    fireEvent.keyDown(picker, { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: /Team/ }));

    expect(mocks.lastListing).toEqual({ label: team.label, remote: true, subfolder: null });
    expect(screen.getByRole("button", { name: "Drive: Team" })).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Folder" })).toHaveTextContent("Team");
    fireEvent.click(screen.getByRole("button", { name: "Move to Team" }));
    expect(onMove).toHaveBeenCalledWith("", "Team", team);
  });

  it("makes a new folder in the picked drive", async () => {
    mocks.invoke.mockResolvedValue("Inbox");
    renderDialog({ destinations: [team] });
    fireEvent.keyDown(screen.getByRole("button", { name: "Drive: My Drive" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: /Team/ }));
    fireEvent.click(screen.getByRole("button", { name: "New folder" }));
    fireEvent.change(nameField(), { target: { value: "Inbox" } });
    fireEvent.click(screen.getByRole("button", { name: "Create folder" }));
    expect(mocks.invoke).toHaveBeenCalledWith(
      "create_remote_folder",
      expect.objectContaining({ label: team.label, ownerSs58: "5Owner", folderHash: "abc", name: "Inbox" }),
    );
  });
});

// The same picker for files dropped outside a drive: nothing moves, so
// nowhere is "already here", and the button names the upload.
describe("MoveDialog picking where an upload goes", () => {
  beforeEach(() => {
    mocks.listings = { "": ["Docs", "Photos"], Photos: [] };
  });

  it("opens with no items, under the upload's title, and uploads into the folder opened", () => {
    const { onMove } = renderDialog({ items: null, upload: { title: "Upload 2 files" } });
    expect(screen.getByText("Upload 2 files")).toBeInTheDocument();
    // The drive's own top level is a fine destination for an upload.
    expect(screen.getByRole("button", { name: "Upload to My Drive" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Photos" }));
    fireEvent.click(screen.getByRole("button", { name: "Upload to Photos" }));
    expect(onMove).toHaveBeenCalledWith("Photos", "Photos", null);
  });

  it("is closed with neither items nor an upload", () => {
    renderDialog({ items: null, upload: null });
    expect(screen.queryByRole("button", { name: /^Upload to/ })).toBeNull();
  });
});
