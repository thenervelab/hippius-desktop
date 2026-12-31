import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Provider, createStore } from "jotai";
import { queryClientAtom } from "jotai-tanstack-query";
import React from "react";
import { toast } from "sonner";
import TrashView from "../TrashView";
import { nextTrashKey } from "../TrashTable";
import { dashboardPageHeaderAtom } from "@/components/dashboard-title-wrapper/dashboardAtoms";
import type { TrashListing, TrashRow } from "@/app/lib/tauri/trash";
import { TRASH_QUERY_KEY } from "@/app/lib/trash/queryKeys";

const calls: Array<[string, Record<string, unknown>]> = [];
let listing: TrashListing;
let restoreAnswers: Array<Array<Record<string, unknown>>> = [];
/** Set to hold `list_trash` / `restore_trash_items` until the test lets them answer. */
let listGate: Promise<void> | null = null;
let restoreGate: Promise<void> | null = null;
let itemFiles: { files: Array<{ path: string; size: number }>; more: boolean } = { files: [], more: false };

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn((cmd: string, args: Record<string, unknown>) => {
    calls.push([cmd, args]);
    if (cmd === "list_trash") return (listGate ?? Promise.resolve()).then(() => listing);
    if (cmd === "restore_trash_items") return (restoreGate ?? Promise.resolve()).then(() => restoreAnswers.shift() ?? []);
    if (cmd === "list_trash_item_files") return Promise.resolve(itemFiles);
    if (cmd === "delete_trash_items_forever") return Promise.resolve({ deleted: 1, failed: [] });
    if (cmd === "empty_trash") return Promise.resolve({ deleted: 2, failed: [] });
    return Promise.resolve(null);
  }),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(() => Promise.resolve(() => undefined)) }));
vi.mock("@/app/lib/wallet-auth-context", () => ({ useWalletAuth: () => ({ polkadotAddress: "5Me" }) }));
vi.mock("@/lib/wallet-auth-context", () => ({ useWalletAuth: () => ({ polkadotAddress: "5Me" }) }));
const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace: vi.fn() }) }));
vi.mock("@/components/ui/page-header", () => ({
  default: ({ title, actions }: { title: string; actions?: React.ReactNode }) => (
    <header>
      <h1>{title}</h1>
      {actions}
    </header>
  ),
}));
vi.mock("sonner", () => ({
  toast: { loading: vi.fn(() => "t"), success: vi.fn(), warning: vi.fn(), error: vi.fn(), dismiss: vi.fn() },
}));

const row = (overrides: Partial<TrashRow> = {}): TrashRow => ({
  label: "hippius",
  driveName: "My Drive",
  shared: false,
  synced: true,
  canDeleteForever: true,
  itemId: "i1",
  isFolder: false,
  name: "report.pdf",
  parentPath: "Legal",
  path: "Legal/report.pdf",
  storedPath: "Legal/report.pdf",
  fileCount: 1,
  totalBytes: 2048,
  trashedAt: Math.floor(Date.now() / 1000),
  purgeAt: Math.floor(Date.now() / 1000) + 12 * 86_400 + 60,
  trashedBy: null,
  nameTaken: false,
  state: "ready",
  restoreMode: null,
  restoreNewPath: null,
  ...overrides,
});

function renderView(queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  const store = createStore();
  store.set(queryClientAtom, queryClient);
  const view = render(
    <QueryClientProvider client={queryClient}>
      <Provider store={store}>
        <TrashView />
      </Provider>
    </QueryClientProvider>,
  );
  return Object.assign(view, { store });
}

const commands = () => calls.map(([cmd]) => cmd);

/** Opens a row's menu and picks an item, as a keyboard user would. */
async function chooseFromMenu(name: string, item: string) {
  const trigger = await screen.findByRole("button", { name: `Actions for ${name}` });
  fireEvent.keyDown(trigger, { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: item }));
}

/** The names in the order the table shows them. */
const shownNames = () =>
  screen.getAllByTestId("trash-row").map((tr) => within(tr).getByRole("button", { name: /^Actions for / }).getAttribute("aria-label")!.replace(/^Actions for /, ""));

/** A row by the name in it. */
const rowOf = (name: string) => screen.getByText(name).closest("tr")!;
const isSelected = (name: string) => rowOf(name).getAttribute("aria-selected");

describe("TrashView", () => {
  beforeEach(() => {
    calls.length = 0;
    restoreAnswers = [];
    listGate = null;
    restoreGate = null;
    itemFiles = { files: [], more: false };
    vi.clearAllMocks();
    listing = {
      items: [row()],
      drives: [{ label: "hippius", name: "My Drive", shared: false, canDeleteForever: true }],
      incomplete: false,
      retentionDays: 30,
    };
  });

  // The top bar names the page, as on every other page. Trash never set
  // it, so the bar kept the default "Welcome to Hippius Drive".
  it("names the page in the top bar", () => {
    const { store } = renderView();
    expect(store.get(dashboardPageHeaderAtom).mainText).toBe("Trash");
  });

  // The info icon beside the name quotes the server's number, never a guess.
  it("explains the page with the server's own number of days", async () => {
    listing.retentionDays = 14;
    const { store } = renderView();
    const said = () => store.get(dashboardPageHeaderAtom).info?.text;
    expect(said()).not.toMatch(/days/);
    await waitFor(() => expect(said()).toContain("after 14 days"));
  });

  it("says Trash is empty, with no Empty Trash and no filters", async () => {
    listing.items = [];
    renderView();
    expect(await screen.findByText("Trash is empty")).toBeTruthy();
    expect(screen.getByText("Items moved to Trash are deleted forever after 30 days.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Empty Trash" })).toBeNull();
  });

  // Drive web's table: no boxes to tick, its column names, and each row's
  // own Delete forever and Restore.
  it("draws Drive web's columns and each row's buttons, with no checkboxes", async () => {
    renderView();
    await screen.findByText("report.pdf");
    const headings = screen.getAllByRole("columnheader").map((th) => th.textContent?.trim());
    expect(headings).toEqual(["Name", "Location", "Size", "Deleted", "Deleted in", ""]);
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Delete report.pdf forever" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Restore report.pdf" })).toBeTruthy();
  });

  it("deletes forever from the row's own button, after asking", async () => {
    renderView();
    fireEvent.click(await screen.findByRole("button", { name: "Delete report.pdf forever" }));
    expect(await screen.findByText("Delete forever?")).toBeTruthy();
    expect(commands()).not.toContain("delete_trash_items_forever");
  });

  it("restores from the row's own button", async () => {
    restoreAnswers = [[{ label: "hippius", itemId: "i1", status: "restored", error: null, path: "Legal/report.pdf" }]];
    renderView();
    fireEvent.click(await screen.findByRole("button", { name: "Restore report.pdf" }));
    await waitFor(() => expect(commands()).toContain("restore_trash_items"));
  });

  // A call that fails outright says what could not be done, not "Something went wrong".
  it("says it couldn't restore when the restore call fails outright", async () => {
    restoreGate = Promise.reject({ kind: "Other", message: "boom" });
    restoreGate.catch(() => {});
    try {
      renderView();
      fireEvent.click(await screen.findByRole("button", { name: "Restore report.pdf" }));
      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith("Couldn't restore it. Try again.", expect.objectContaining({ id: "t" })),
      );
    } finally {
      restoreGate = null;
    }
  });

  it("offers no Delete forever button where only an owner or manager can delete", async () => {
    listing.items = [row({ canDeleteForever: false, shared: true })];
    renderView();
    await screen.findByText("report.pdf");
    expect(screen.queryByRole("button", { name: "Delete report.pdf forever" })).toBeNull();
    expect(screen.getByRole("button", { name: "Restore report.pdf" })).toBeTruthy();
  });

  it("lists an item with where it was, when it is deleted forever, and its size", async () => {
    renderView();
    expect(await screen.findByText("report.pdf")).toBeTruthy();
    expect(screen.getByText("Items in Trash are deleted forever after 30 days.")).toBeTruthy();
    expect(screen.getAllByText(/My Drive \/ Legal/).length).toBeGreaterThan(0);
    expect(screen.getByText("12 days")).toBeTruthy();
    expect(screen.getByText("2.05 KB")).toBeTruthy();
  });

  it("uses the server's retention and each item's own purge time", async () => {
    listing.retentionDays = 7;
    listing.items = [row({ purgeAt: Math.floor(Date.now() / 1000) + 5 * 86_400 + 60 })];
    renderView();
    expect(await screen.findByText("Items in Trash are deleted forever after 7 days.")).toBeTruthy();
    expect(screen.getByText("5 days")).toBeTruthy();
  });

  it("finishes a restore that stopped part way, the way it started", async () => {
    listing.items = [row({ isFolder: true, name: "Trip", path: "Trip", storedPath: "Trip", parentPath: "", state: "restoring", restoreMode: "rename", restoreNewPath: "Trip (1)" })];
    restoreAnswers = [[{ label: "hippius", itemId: "i1", status: "restored", error: null, path: "Trip (1)" }]];
    renderView();
    expect(await screen.findByText("Restore not finished")).toBeTruthy();
    await chooseFromMenu("Trip", "Finish restoring");
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    const sent = calls.find(([cmd]) => cmd === "restore_trash_items")![1];
    expect(sent.items).toEqual([expect.objectContaining({ itemId: "i1", restoreMode: "rename", restoreNewPath: "Trip (1)", storedPath: "Trip" })]);
  });

  it("says a folder whose move to Trash stopped part way is still moving", async () => {
    listing.items = [row({ isFolder: true, name: "Big", path: "Big", parentPath: "", state: "trashing" })];
    renderView();
    expect(await screen.findByText("Still moving to Trash")).toBeTruthy();
  });

  it("restores in place and offers Show", async () => {
    restoreAnswers = [[{ label: "hippius", itemId: "i1", status: "restored", error: null, path: "Legal/report.pdf" }]];
    renderView();
    await chooseFromMenu("report.pdf", "Restore");
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    const sent = calls.find(([cmd]) => cmd === "restore_trash_items")![1];
    expect(sent.items).toEqual([
      {
        label: "hippius",
        itemId: "i1",
        path: "Legal/report.pdf",
        storedPath: "Legal/report.pdf",
        isFolder: false,
        fileCount: 1,
        onClash: "ask",
        restoreMode: null,
        restoreNewPath: null,
      },
    ]);
    const [title, options] = vi.mocked(toast.success).mock.calls[0] as [string, { action: { label: string; onClick: () => void } }];
    expect(title).toBe("Restored “report.pdf”");
    expect(options.action.label).toBe("Show");
    options.action.onClick();
    expect(push).toHaveBeenCalledWith(expect.stringContaining("openFile=report.pdf"));
  });

  it("asks Keep both or Skip when the name is taken, and keeps both on request", async () => {
    restoreAnswers = [
      [{ label: "hippius", itemId: "i1", status: "clash", error: null, path: "Legal/report.pdf" }],
      [{ label: "hippius", itemId: "i1", status: "restored", error: null, path: "Legal/report (1).pdf" }],
    ];
    renderView();
    await chooseFromMenu("report.pdf", "Restore");
    const keep = await screen.findByRole("button", { name: /Keep both/ });
    expect(screen.queryByRole("button", { name: /Replace/ })).toBeNull();
    fireEvent.click(keep);
    await waitFor(() => expect(calls.filter(([cmd]) => cmd === "restore_trash_items")).toHaveLength(2));
    const second = calls.filter(([cmd]) => cmd === "restore_trash_items")[1][1];
    expect((second.items as Array<{ onClash: string }>)[0].onClash).toBe("keepBoth");
  });

  it("asks before deleting forever, then deletes the selection", async () => {
    renderView();
    fireEvent.click(await screen.findByText("report.pdf"));
    const toolbar = screen.getByRole("toolbar", { name: "Selected items" });
    fireEvent.click(within(toolbar).getByRole("button", { name: "Delete forever" }));
    expect(await screen.findByText("Delete forever?")).toBeTruthy();
    expect(screen.getByText("“report.pdf” will be deleted. This can't be undone.")).toBeTruthy();
    expect(commands()).not.toContain("delete_trash_items_forever");
    const confirmButtons = screen.getAllByRole("button", { name: "Delete forever" });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]);
    await waitFor(() => expect(commands()).toContain("delete_trash_items_forever"));
    expect(calls.find(([cmd]) => cmd === "delete_trash_items_forever")![1].items).toEqual([{ label: "hippius", itemId: "i1" }]);
  });

  it("does not let an Editor delete forever", async () => {
    listing.items = [row({ canDeleteForever: false, shared: true })];
    renderView();
    fireEvent.click(await screen.findByText("report.pdf"));
    const toolbar = screen.getByRole("toolbar", { name: "Selected items" });
    const button = within(toolbar).getByRole("button", { name: "Delete forever" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Empty Trash" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("empties Trash after asking", async () => {
    listing.items = [row(), row({ itemId: "i2", name: "b.txt", path: "b.txt", parentPath: "" })];
    renderView();
    await screen.findByText("b.txt");
    fireEvent.click(screen.getByRole("button", { name: "Empty Trash" }));
    expect(await screen.findByText("All 2 items in Trash will be deleted. This can't be undone.")).toBeTruthy();
    const confirm = screen.getAllByRole("button", { name: "Empty Trash" });
    fireEvent.click(confirm[confirm.length - 1]);
    await waitFor(() => expect(commands()).toContain("empty_trash"));
    expect(calls.find(([cmd]) => cmd === "empty_trash")![1].labels).toEqual(["hippius"]);
  });

  it("selects every row with Cmd A, and a click on the empty panel lets go", async () => {
    listing.items = [row(), row({ itemId: "i2", name: "b.txt" })];
    renderView();
    await screen.findByText("b.txt");
    fireEvent.keyDown(window, { key: "a", metaKey: true });
    expect(screen.getByText("2 selected")).toBeTruthy();
    fireEvent.click(screen.getByRole("grid", { name: "Trash" }).parentElement!.parentElement!);
    expect(screen.queryByRole("toolbar", { name: "Selected items" })).toBeNull();
  });

  it("offers Restore in the selection bar", async () => {
    renderView();
    fireEvent.click(await screen.findByText("report.pdf"));
    const toolbar = screen.getByRole("toolbar", { name: "Selected items" });
    expect(within(toolbar).getByRole("button", { name: "Restore" })).toBeTruthy();
  });

  it("selects a row by clicking it, and shows it as selected", async () => {
    renderView();
    const name = await screen.findByText("report.pdf");
    const tr = name.closest("tr")!;
    expect(tr.getAttribute("aria-selected")).toBe("false");
    fireEvent.click(name);
    expect(tr.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText("1 selected")).toBeTruthy();
  });

  it("sorts by name, size and when it was deleted, from the headers", async () => {
    const now = Math.floor(Date.now() / 1000);
    listing.items = [
      row({ itemId: "a", name: "b-middle.txt", parentPath: "Zeta", totalBytes: 500, purgeAt: now + 20 * 86_400 }),
      row({ itemId: "b", name: "a-small.txt", parentPath: "Alpha", totalBytes: 10, purgeAt: now + 3 * 86_400 }),
      row({ itemId: "c", name: "file 10.txt", parentPath: "Mid", totalBytes: 9000, purgeAt: now + 9 * 86_400 }),
      row({ itemId: "d", name: "file 9.txt", parentPath: "Beta", totalBytes: 700, purgeAt: now + 29 * 86_400 }),
    ];
    renderView();
    await screen.findByText("a-small.txt");
    // Until a header is chosen, the order Rust listed them in.
    expect(shownNames()).toEqual(["b-middle.txt", "a-small.txt", "file 10.txt", "file 9.txt"]);

    const header = (label: string) => screen.getByRole("columnheader", { name: new RegExp(label) });
    fireEvent.click(header("Name"));
    // Numbers in names sort as numbers, as in Drive and Finder.
    expect(shownNames()).toEqual(["a-small.txt", "b-middle.txt", "file 9.txt", "file 10.txt"]);
    fireEvent.click(header("Name"));
    expect(shownNames()).toEqual(["file 10.txt", "file 9.txt", "b-middle.txt", "a-small.txt"]);

    // Location and Deleted in are not sorted by, as on Drive web.
    fireEvent.click(header("Location"));
    expect(shownNames()).toEqual(["file 10.txt", "file 9.txt", "b-middle.txt", "a-small.txt"]);

    // Largest first, as Drive's size column does.
    fireEvent.click(header("Size"));
    expect(shownNames()).toEqual(["file 10.txt", "file 9.txt", "b-middle.txt", "a-small.txt"]);
  });

  it("keeps the selection when the order changes", async () => {
    listing.items = [row(), row({ itemId: "i2", name: "a.txt", path: "a.txt", parentPath: "" })];
    renderView();
    fireEvent.click(await screen.findByText("report.pdf"));
    fireEvent.click(screen.getByRole("columnheader", { name: /Name/ }));
    expect(shownNames()).toEqual(["a.txt", "report.pdf"]);
    expect(isSelected("report.pdf")).toBe("true");
    expect(isSelected("a.txt")).toBe("false");
  });

  describe("selecting many", () => {
    const four = () => [
      row({ itemId: "a", name: "a.txt", path: "a.txt", parentPath: "" }),
      row({ itemId: "b", name: "b.txt", path: "b.txt", parentPath: "" }),
      row({ itemId: "c", name: "c.txt", path: "c.txt", parentPath: "" }),
      row({ itemId: "d", name: "d.txt", path: "d.txt", parentPath: "", canDeleteForever: false }),
    ];
    const isChecked = isSelected;

    it("picks one row with a click, as Finder does, and clears with Clear selection", async () => {
      listing.items = four();
      renderView();
      fireEvent.click(await screen.findByText("b.txt"));
      fireEvent.click(rowOf("c.txt"));
      expect(["a.txt", "b.txt", "c.txt", "d.txt"].map(isChecked)).toEqual(["false", "false", "true", "false"]);
      fireEvent.click(within(screen.getByRole("toolbar", { name: "Selected items" })).getByRole("button", { name: "Clear selection" }));
      expect(screen.queryByRole("toolbar", { name: "Selected items" })).toBeNull();
    });

    it("selects a range with Shift-click, in the order shown", async () => {
      listing.items = four();
      renderView();
      fireEvent.click(await screen.findByText("b.txt"));
      fireEvent.click(rowOf("d.txt"), { shiftKey: true });
      expect(["a.txt", "b.txt", "c.txt", "d.txt"].map(isChecked)).toEqual(["false", "true", "true", "true"]);

      // Sorted Z to A, the same two ends cover the rows now between them.
      fireEvent.click(screen.getByRole("columnheader", { name: /Name/ }));
      fireEvent.click(screen.getByRole("columnheader", { name: /Name/ }));
      fireEvent.click(rowOf("d.txt"));
      fireEvent.click(rowOf("a.txt"), { shiftKey: true });
      expect(screen.getByText("4 selected")).toBeTruthy();
    });

    it("adds rows one at a time with Cmd-click, and starts a range from the last one", async () => {
      listing.items = four();
      renderView();
      fireEvent.click(await screen.findByText("a.txt"), { metaKey: true });
      fireEvent.click(screen.getByText("c.txt"), { metaKey: true });
      expect(["a.txt", "b.txt", "c.txt", "d.txt"].map(isChecked)).toEqual(["true", "false", "true", "false"]);
      fireEvent.click(rowOf("d.txt"), { shiftKey: true });
      expect(["a.txt", "b.txt", "c.txt", "d.txt"].map(isChecked)).toEqual(["false", "false", "true", "true"]);
      // Cmd-click on a picked row takes it out again.
      fireEvent.click(rowOf("d.txt"), { metaKey: true });
      expect(["a.txt", "b.txt", "c.txt", "d.txt"].map(isChecked)).toEqual(["false", "false", "true", "false"]);
    });

    it("restores the whole selection in one call, with one toast that counts what came back", async () => {
      listing.items = four();
      restoreAnswers = [
        [
          { label: "hippius", itemId: "a", status: "restored", error: null, path: "a.txt" },
          { label: "hippius", itemId: "b", status: "restored", error: null, path: "b.txt" },
          { label: "hippius", itemId: "c", status: "failed", error: "Server said no.", path: "c.txt" },
        ],
      ];
      renderView();
      fireEvent.click(await screen.findByText("a.txt"));
      fireEvent.click(rowOf("c.txt"), { shiftKey: true });
      fireEvent.click(within(screen.getByRole("toolbar", { name: "Selected items" })).getByRole("button", { name: "Restore" }));
      await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
      const sends = calls.filter(([cmd]) => cmd === "restore_trash_items");
      expect(sends).toHaveLength(1);
      expect((sends[0][1].items as Array<{ itemId: string }>).map((i) => i.itemId)).toEqual(["a", "b", "c"]);
      const [title, options] = vi.mocked(toast.success).mock.calls[0] as [string, { description?: string }];
      expect(title).toBe("Restored 2 items");
      expect(options.description).toBe("1 item couldn't be restored.");
    });

    it("deletes the whole selection forever after one question that counts it, and says what was left", async () => {
      listing.items = four();
      renderView();
      fireEvent.click(await screen.findByText("a.txt"));
      fireEvent.click(rowOf("c.txt"), { shiftKey: true });
      const { invoke } = await import("@tauri-apps/api/core");
      vi.mocked(invoke).mockImplementationOnce(async (cmd: string, args?: unknown) => {
        calls.push([cmd, args as Record<string, unknown>]);
        return { deleted: 2, failed: ["“c.txt” is already gone."] };
      });
      fireEvent.click(within(screen.getByRole("toolbar", { name: "Selected items" })).getByRole("button", { name: "Delete forever" }));
      expect(await screen.findByText("These 3 items will be deleted. This can't be undone.")).toBeTruthy();
      const confirmButtons = screen.getAllByRole("button", { name: "Delete forever" });
      fireEvent.click(confirmButtons[confirmButtons.length - 1]);
      await waitFor(() => expect(toast.success).toHaveBeenCalled());
      expect(calls.filter(([cmd]) => cmd === "delete_trash_items_forever")).toHaveLength(1);
      expect((calls.find(([cmd]) => cmd === "delete_trash_items_forever")![1].items as Array<{ itemId: string }>).map((i) => i.itemId)).toEqual(["a", "b", "c"]);
      const [title, options] = vi.mocked(toast.success).mock.calls[0] as [string, { description?: string }];
      expect(title).toBe("Deleted 2 items");
      expect(options.description).toBe("1 item couldn't be deleted. “c.txt” is already gone.");
    });

    it("opens Restore and Delete forever on a right-click, for that row alone when it was not picked", async () => {
      listing.items = four();
      renderView();
      fireEvent.click(await screen.findByText("a.txt"));
      fireEvent.contextMenu(rowOf("b.txt"), { clientX: 200, clientY: 120 });
      const menu = await screen.findByRole("menu", { name: "b.txt" });
      expect(within(menu).getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["Restore", "Delete forever"]);
      expect(["a.txt", "b.txt", "c.txt", "d.txt"].map(isChecked)).toEqual(["false", "true", "false", "false"]);
      fireEvent.click(within(menu).getByRole("menuitem", { name: "Restore" }));
      await waitFor(() => expect(commands()).toContain("restore_trash_items"));
      const send = calls.find(([cmd]) => cmd === "restore_trash_items")!;
      expect((send[1].items as Array<{ itemId: string }>).map((i) => i.itemId)).toEqual(["b"]);
    });

    it("acts on the whole selection when the right-clicked row is in it", async () => {
      listing.items = four();
      renderView();
      fireEvent.click(await screen.findByText("a.txt"));
      fireEvent.click(rowOf("c.txt"), { shiftKey: true });
      fireEvent.contextMenu(rowOf("b.txt"), { clientX: 200, clientY: 120 });
      const menu = await screen.findByRole("menu", { name: "3 items" });
      fireEvent.click(within(menu).getByRole("menuitem", { name: "Delete forever" }));
      expect(await screen.findByText("These 3 items will be deleted. This can't be undone.")).toBeTruthy();
    });

    it("greys Delete forever in the right-click menu for an item only an owner or manager can delete", async () => {
      listing.items = four();
      renderView();
      fireEvent.contextMenu(await screen.findByText("d.txt"), { clientX: 200, clientY: 120 });
      const menu = await screen.findByRole("menu", { name: "d.txt" });
      expect(within(menu).getByRole("menuitem", { name: "Delete forever" }).getAttribute("aria-disabled")).toBe("true");
    });

    it("moves the selection with the arrow keys, and extends it with Shift", async () => {
      listing.items = four();
      renderView();
      await screen.findByText("a.txt");
      fireEvent.keyDown(window, { key: "ArrowDown" });
      expect(["a.txt", "b.txt", "c.txt", "d.txt"].map(isChecked)).toEqual(["true", "false", "false", "false"]);
      fireEvent.keyDown(window, { key: "ArrowDown" });
      expect(["a.txt", "b.txt", "c.txt", "d.txt"].map(isChecked)).toEqual(["false", "true", "false", "false"]);
      expect(document.activeElement).toBe(rowOf("b.txt"));
      fireEvent.keyDown(window, { key: "ArrowDown", shiftKey: true });
      fireEvent.keyDown(window, { key: "ArrowDown", shiftKey: true });
      expect(["a.txt", "b.txt", "c.txt", "d.txt"].map(isChecked)).toEqual(["false", "true", "true", "true"]);
      fireEvent.keyDown(window, { key: "Home" });
      expect(["a.txt", "b.txt", "c.txt", "d.txt"].map(isChecked)).toEqual(["true", "false", "false", "false"]);
      fireEvent.keyDown(window, { key: "ArrowUp" });
      expect(isChecked("a.txt")).toBe("true");
    });

    it("leaves the arrow keys to the search field", async () => {
      listing.items = four();
      renderView();
      await screen.findByText("a.txt");
      const input = document.createElement("input");
      document.body.appendChild(input);
      fireEvent.keyDown(input, { key: "ArrowDown" });
      expect(screen.queryByRole("toolbar", { name: "Selected items" })).toBeNull();
      input.remove();
    });

    it("does not offer Delete forever for a selection holding an item only an owner or manager can delete", async () => {
      listing.items = four();
      renderView();
      await screen.findByText("a.txt");
      fireEvent.keyDown(window, { key: "a", metaKey: true });
      const toolbar = screen.getByRole("toolbar", { name: "Selected items" });
      expect((within(toolbar).getByRole("button", { name: "Delete forever" }) as HTMLButtonElement).disabled).toBe(true);
      expect((within(toolbar).getByRole("button", { name: "Restore" }) as HTMLButtonElement).disabled).toBe(false);
    });
  });

  // The drive filter is the drive toolbar's compact pill (a button and a
  // small menu), not a form select, and it narrows the list to one drive.
  describe("the drive filter", () => {
    beforeEach(() => {
      listing.items = [
        row({ itemId: "a", name: "a.txt", path: "a.txt", label: "hippius", driveName: "My Drive" }),
        row({ itemId: "b", name: "b.txt", path: "b.txt", label: "downloads", driveName: "Downloads" }),
      ];
      listing.drives = [
        { label: "hippius", name: "My Drive", shared: false, canDeleteForever: true },
        { label: "downloads", name: "Downloads", shared: false, canDeleteForever: true },
      ];
    });

    it("shows one drive's items once that drive is picked", async () => {
      renderView();
      expect(await screen.findByText("b.txt")).toBeTruthy();
      expect(screen.queryByRole("combobox")).toBeNull();
      const pill = screen.getByRole("button", { name: "Drive" });
      expect(pill.textContent).toBe("All drives");
      fireEvent.keyDown(pill, { key: "Enter" });
      fireEvent.click(await screen.findByRole("menuitem", { name: "Downloads" }));
      await waitFor(() => expect(screen.queryByText("a.txt")).toBeNull());
      expect(screen.getByText("b.txt")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Drive" }).textContent).toBe("Downloads");
    });

    it("is not drawn while only one drive has items", async () => {
      listing.items = [row()];
      renderView();
      expect(await screen.findByText("report.pdf")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Drive" })).toBeNull();
    });
  });

  describe("fresh on every visit", () => {
    it("shows loading rows, never the old list's empty state, until a fresh list is read", async () => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      // The last visit saw an empty Trash; a file has been deleted since.
      queryClient.setQueryData([TRASH_QUERY_KEY, "5Me"], { ...listing, items: [] });
      let open: () => void = () => {};
      listGate = new Promise((resolve) => {
        open = resolve;
      });
      renderView(queryClient);
      expect(screen.getByLabelText("Loading Trash")).toBeTruthy();
      expect(screen.queryByText("Trash is empty")).toBeNull();
      // The retention line and the search have their places held meanwhile.
      expect(screen.getByTestId("trash-lead-loading")).toBeTruthy();
      expect(screen.queryByText(/deleted forever after/)).toBeNull();
      open();
      expect(await screen.findByText("report.pdf")).toBeTruthy();
      expect(screen.queryByLabelText("Loading Trash")).toBeNull();
      expect(screen.queryByTestId("trash-lead-loading")).toBeNull();
      expect(screen.getByText(/deleted forever after/)).toBeTruthy();
      expect(screen.getByRole("button", { name: "Search Trash" })).toBeTruthy();
    });

    it("takes a restored row off the list before the restore has answered", async () => {
      let answer: () => void = () => {};
      restoreGate = new Promise((resolve) => {
        answer = resolve;
      });
      restoreAnswers = [[{ label: "hippius", itemId: "i1", status: "restored", error: null, path: "Legal/report.pdf" }]];
      renderView();
      await chooseFromMenu("report.pdf", "Restore");
      await waitFor(() => expect(screen.queryByText("report.pdf")).toBeNull());
      listing = { ...listing, items: [] };
      answer();
      expect(await screen.findByText("Trash is empty")).toBeTruthy();
    });

    it("brings a row back when its restore fails", async () => {
      restoreAnswers = [[{ label: "hippius", itemId: "i1", status: "failed", error: "Hippius didn't answer. Try again.", path: "Legal/report.pdf" }]];
      renderView();
      await chooseFromMenu("report.pdf", "Restore");
      await waitFor(() => expect(toast.error).toHaveBeenCalled());
      expect(await screen.findByText("report.pdf")).toBeTruthy();
    });
  });

  describe("search", () => {
    beforeEach(() => {
      listing.items = [row(), row({ itemId: "i2", name: "Holiday.jpg", path: "Holiday.jpg", parentPath: "" })];
    });

    it("narrows the list by name, any case", async () => {
      renderView();
      await screen.findByText("report.pdf");
      fireEvent.click(screen.getByRole("button", { name: "Search Trash" }));
      fireEvent.change(screen.getByPlaceholderText("Search Trash"), { target: { value: "HOLI" } });
      expect(shownNames()).toEqual(["Holiday.jpg"]);
    });

    it("says nothing matches, and Clear search shows every row again", async () => {
      renderView();
      await screen.findByText("report.pdf");
      fireEvent.click(screen.getByRole("button", { name: "Search Trash" }));
      fireEvent.change(screen.getByPlaceholderText("Search Trash"), { target: { value: "zzz" } });
      expect(screen.getByText("Nothing in Trash matches")).toBeTruthy();
      expect(screen.queryByText("Trash is empty")).toBeNull();
      fireEvent.click(screen.getByText("Clear search", { selector: "button" }));
      expect(shownNames()).toHaveLength(2);
    });
  });

  describe("filters", () => {
    beforeEach(() => {
      const day = 86_400;
      const now = Math.floor(Date.now() / 1000);
      listing.items = [
        row({ itemId: "a", name: "big.mov", totalBytes: 300_000_000, trashedAt: now - 20 * day }),
        row({ itemId: "b", name: "notes.pdf", totalBytes: 4_000, trashedAt: now }),
        row({ itemId: "c", name: "Old", isFolder: true, totalBytes: 9_000, trashedAt: now }),
      ];
    });

    it("draws the File type, Size and Date range filters", async () => {
      renderView();
      await screen.findByText("big.mov");
      const pills = screen
        .getAllByRole("button")
        .filter((b) => b.getAttribute("aria-haspopup") === "menu" || b.getAttribute("aria-haspopup") === "dialog")
        .map((b) => b.textContent?.trim().toLowerCase());
      expect(pills).toEqual(expect.arrayContaining(["file type", "size", "date range"]));
    });
  });

  describe("name alignment", () => {
    it("starts names at the heading when no folder is listed: no chevron rail", async () => {
      renderView();
      await screen.findByText("report.pdf");
      expect(screen.queryByRole("button", { name: /^(Expand|Collapse) / })).toBeNull();
      expect((screen.getByRole("columnheader", { name: /Name/ }) as HTMLElement).style.paddingLeft).toBe("");
    });

    it("gives every row the chevron's rail when a folder is listed", async () => {
      listing.items = [row(), row({ itemId: "i2", isFolder: true, name: "Trip", path: "Work/Trip", storedPath: "Work/Trip", parentPath: "Work", fileCount: 5 })];
      renderView();
      await screen.findByText("report.pdf");
      expect(screen.getAllByRole("button", { name: "Expand Trip" })).toHaveLength(1);
      expect((screen.getByRole("columnheader", { name: /Name/ }) as HTMLElement).style.paddingLeft).toBe("25px");
    });
  });

  describe("a folder in Trash", () => {
    beforeEach(() => {
      listing.items = [row({ isFolder: true, name: "Trip", path: "Work/Trip", storedPath: "Work/Trip", parentPath: "Work", fileCount: 5 })];
      itemFiles = { files: [{ path: "day1/a.jpg", size: 2048 }, { path: "notes.txt", size: 10 }], more: true };
    });

    it("opens in place to show what it holds, and closes again", async () => {
      renderView();
      fireEvent.click(await screen.findByRole("button", { name: "Expand Trip" }));
      expect(await screen.findByText("day1/a.jpg")).toBeTruthy();
      expect(screen.getByText("notes.txt")).toBeTruthy();
      expect(screen.getByText("3 more files")).toBeTruthy();
      expect(calls.find(([cmd]) => cmd === "list_trash_item_files")?.[1]).toEqual({
        accountId: "5Me",
        label: "hippius",
        itemId: "i1",
        folderPath: "Work/Trip",
      });
      // Opening it selects nothing.
      expect(screen.queryByRole("toolbar", { name: "Selected items" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Collapse Trip" }));
      expect(screen.queryByText("day1/a.jpg")).toBeNull();
    });

    it("is restored as a whole from its own row while open", async () => {
      restoreAnswers = [[{ label: "hippius", itemId: "i1", status: "restored", error: null, path: "Work/Trip" }]];
      renderView();
      fireEvent.click(await screen.findByRole("button", { name: "Expand Trip" }));
      await screen.findByText("day1/a.jpg");
      await chooseFromMenu("Trip", "Restore");
      await waitFor(() => expect(commands()).toContain("restore_trash_items"));
      const [, args] = calls.find(([cmd]) => cmd === "restore_trash_items")!;
      expect((args.items as Array<{ itemId: string }>).map((i) => i.itemId)).toEqual(["i1"]);
    });

    it("says when it is empty", async () => {
      itemFiles = { files: [], more: false };
      renderView();
      fireEvent.click(await screen.findByRole("button", { name: "Expand Trip" }));
      expect(await screen.findByText("This folder is empty.")).toBeTruthy();
    });
  });
});

describe("nextTrashKey", () => {
  const order = ["a", "b", "c"];
  it("steps from the row it is on and stops at the ends", () => {
    expect(nextTrashKey(order, "a", 1)).toBe("b");
    expect(nextTrashKey(order, "c", 1)).toBe("c");
    expect(nextTrashKey(order, "a", -1)).toBe("a");
  });
  it("starts at the first row going down and the last going up", () => {
    expect(nextTrashKey(order, null, 1)).toBe("a");
    expect(nextTrashKey(order, null, -1)).toBe("c");
    expect(nextTrashKey(order, "gone", 1)).toBe("a");
  });
  it("goes to the ends on Home and End, and nowhere in an empty list", () => {
    expect(nextTrashKey(order, "b", -Infinity)).toBe("a");
    expect(nextTrashKey(order, "b", Infinity)).toBe("c");
    expect(nextTrashKey([], null, 1)).toBeNull();
  });
});
