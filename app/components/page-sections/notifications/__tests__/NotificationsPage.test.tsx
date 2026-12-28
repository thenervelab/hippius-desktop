// The notifications page is a list beside the open notification, as in Mail:
// each pane scrolls on its own, so the one clicked far down the list is shown
// at once; the arrows move through the list and show the next one; Delete
// removes the selected one and the next takes its place. In a narrow panel
// the open notification replaces the list, with Back.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Provider, createStore } from "jotai";
import type { NotificationRow } from "@/app/lib/helpers/notificationsDb";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(""),
  usePathname: () => "/notifications",
}));
const walletAuth = { polkadotAddress: "5Account" };
vi.mock("@/app/lib/wallet-auth-context", () => ({ useWalletAuth: () => walletAuth }));
vi.mock("@/components/dashboard-title-wrapper", () => ({
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: vi.fn(async () => "1.0.0") }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
class NoIntersections {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}
vi.stubGlobal("IntersectionObserver", NoIntersections);

// An in-memory notifications table behind the IPC.
let rows: NotificationRow[] = [];
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

const row = (id: number, unread = true): NotificationRow =>
  ({
    id,
    userAddress: "5Account",
    notificationType: "Files",
    notificationSubtype: null,
    titleText: `Note ${id}`,
    description: `About note ${id}`,
    linkText: null,
    link: null,
    isUnread: unread,
    creationTime: Date.now() - id * 60_000,
    isDeleted: false,
    deletedAt: null,
    releaseNotes: null,
  }) as unknown as NotificationRow;

beforeEach(() => {
  rows = Array.from({ length: 6 }, (_, i) => row(i + 1));
  invoke.mockReset().mockImplementation(async (command: string, args?: { id?: number }) => {
    switch (command) {
      case "get_local_enabled_notification_types":
        return ["Files"];
      case "list_notifications":
        return rows.map((r) => ({ ...r }));
      case "get_unread_count":
        return rows.filter((r) => r.isUnread).length;
      case "mark_notification_read":
        rows = rows.map((r) => (r.id === args?.id ? { ...r, isUnread: false } : r));
        return null;
      case "mark_notification_unread":
        rows = rows.map((r) => (r.id === args?.id ? { ...r, isUnread: true } : r));
        return null;
      case "delete_notification":
        rows = rows.filter((r) => r.id !== args?.id);
        return null;
      default:
        return null;
    }
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

import Notifications from "../index";

async function show() {
  render(
    <Provider store={createStore()}>
      <Notifications />
    </Provider>,
  );
  await screen.findAllByRole("button", { name: /Note 6$/ });
}

const list = () => screen.getByRole("list", { name: "Notifications" });
const name = (id: number) => within(list()).getByRole("button", { name: new RegExp(`^(Unread: )?Note ${id}$`) });
const detailTitle = () => screen.queryAllByText(/^Note \d+$/).find((el) => el.tagName === "P")?.textContent ?? null;
const reads = () => invoke.mock.calls.filter(([c]) => c === "mark_notification_read").map(([, a]) => a.id);
const deletes = () => invoke.mock.calls.filter(([c]) => c === "delete_notification").map(([, a]) => a.id);
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 250))));

describe("the page and its two panes", () => {
  it("fills the window instead of growing with the list, and the list scrolls itself", async () => {
    await show();
    // The chat page's fix: a 0px basis in a column with no height of its own.
    // flex-1 (a 0% basis) let the page grow to the list's height and scroll.
    const page = list().closest(".basis-\\[0px\\]");
    expect(page).not.toBeNull();
    expect(page).toHaveClass("min-h-0", "grow");
    expect(list()).toHaveClass("overflow-y-auto");
  });

  it("shows nothing open until one is picked, then that one", async () => {
    await show();
    expect(screen.getByText("Select a notification to view details")).toBeInTheDocument();
    fireEvent.click(name(5));
    await waitFor(() => expect(detailTitle()).toBe("Note 5"));
    expect(reads()).toEqual([5]);
  });

  it("opens each notification at its own top, not where the last one was scrolled to", async () => {
    await show();
    fireEvent.click(name(2));
    await waitFor(() => expect(detailTitle()).toBe("Note 2"));
    const first = screen.getByText("About note 2").closest(".overflow-y-auto")!;
    first.scrollTop = 400;
    fireEvent.click(name(3));
    await waitFor(() => expect(detailTitle()).toBe("Note 3"));
    const second = screen.getByText("About note 3").closest(".overflow-y-auto")!;
    expect(second).not.toBe(first);
    expect(second.scrollTop).toBe(0);
  });
});

describe("the keyboard", () => {
  it("has one row in the Tab order: the first, then the selected one", async () => {
    await show();
    const tabbable = () =>
      within(list())
        .getAllByRole("button")
        .filter((b) => b.tabIndex === 0)
        .map((b) => b.getAttribute("aria-label") ?? b.textContent);
    expect(tabbable()).toEqual(["Unread: Note 1", "Delete Note 1"]);
    fireEvent.click(name(4));
    await waitFor(() => expect(tabbable()).toEqual(["Note 4", "Delete Note 4"]));
  });

  it("hands the keyboard to a clicked row, so the arrows go on from it", async () => {
    await show();
    fireEvent.click(name(3).closest("[role=listitem]")!);
    expect(document.activeElement).toBe(name(3));
  });

  it("moves with the arrows and shows each one it lands on", async () => {
    await show();
    fireEvent.click(name(2));
    fireEvent.keyDown(name(2), { key: "ArrowDown" });
    await waitFor(() => expect(detailTitle()).toBe("Note 3"));
    expect(name(3)).toHaveAttribute("aria-current", "true");
    expect(document.activeElement).toBe(name(3));
    fireEvent.keyDown(name(3), { key: "ArrowUp" });
    fireEvent.keyDown(name(2), { key: "ArrowUp" });
    await waitFor(() => expect(detailTitle()).toBe("Note 1"));
    expect(reads()).toEqual([2, 3, 2, 1]);
  });

  it("stays put at either end, and Home and End jump there", async () => {
    await show();
    fireEvent.click(name(1));
    fireEvent.keyDown(name(1), { key: "ArrowUp" });
    expect(detailTitle()).toBe("Note 1");
    fireEvent.keyDown(name(1), { key: "End" });
    await waitFor(() => expect(detailTitle()).toBe("Note 6"));
    fireEvent.keyDown(name(6), { key: "ArrowDown" });
    expect(detailTitle()).toBe("Note 6");
    fireEvent.keyDown(name(6), { key: "Home" });
    await waitFor(() => expect(detailTitle()).toBe("Note 1"));
  });

  it("starts at the top when nothing is selected", async () => {
    await show();
    fireEvent.keyDown(name(1), { key: "ArrowDown" });
    await waitFor(() => expect(detailTitle()).toBe("Note 1"));
  });

  it("brings the selected row into view as the arrows move", async () => {
    const scrolled: string[] = [];
    vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(function (this: HTMLElement) {
      scrolled.push(this.getAttribute("data-notification-id") ?? "");
    });
    await show();
    fireEvent.click(name(4));
    fireEvent.keyDown(name(4), { key: "ArrowDown" });
    await waitFor(() => expect(scrolled).toContain("5"));
  });

  it("deletes the selected one with Delete and shows the one that took its place", async () => {
    await show();
    fireEvent.click(name(3));
    fireEvent.keyDown(name(3), { key: "Delete" });
    await settle();
    expect(deletes()).toEqual([3]);
    await waitFor(() => expect(detailTitle()).toBe("Note 4"));
    expect(screen.queryByRole("button", { name: /^(Unread: )?Note 3$/ })).toBeNull();
    expect(document.activeElement).toBe(name(4));
  });

  it("goes to the one before when the last is deleted (Backspace, as Mail)", async () => {
    await show();
    fireEvent.click(name(6));
    fireEvent.keyDown(name(6), { key: "Backspace" });
    await settle();
    expect(deletes()).toEqual([6]);
    await waitFor(() => expect(detailTitle()).toBe("Note 5"));
  });

  it("moves on the same way when the open one is deleted from its row's bin", async () => {
    await show();
    fireEvent.click(name(2));
    fireEvent.click(screen.getByRole("button", { name: "Delete Note 2" }));
    await settle();
    await waitFor(() => expect(detailTitle()).toBe("Note 3"));
  });

  it("leaves the open one alone when another row is deleted", async () => {
    await show();
    fireEvent.click(name(2));
    fireEvent.click(screen.getByRole("button", { name: "Delete Note 5" }));
    await settle();
    expect(deletes()).toEqual([5]);
    expect(detailTitle()).toBe("Note 2");
  });

  it("rings the focused row only while the keyboard is in use, not after a click", async () => {
    await show();
    fireEvent.pointerDown(name(2));
    fireEvent.click(name(2));
    expect(list()).not.toHaveAttribute("data-keyboard");
    fireEvent.keyDown(name(2), { key: "ArrowDown" });
    expect(list()).toHaveAttribute("data-keyboard", "true");
    fireEvent.pointerDown(name(3));
    expect(list()).not.toHaveAttribute("data-keyboard");
  });

  it("ignores the arrows with Cmd held, for the app's own shortcuts", async () => {
    await show();
    fireEvent.click(name(2));
    fireEvent.keyDown(name(2), { key: "ArrowDown", metaKey: true });
    expect(detailTitle()).toBe("Note 2");
  });
});

describe("only unread", () => {
  it("keeps the ones opened there in the list, so the arrows go on from them", async () => {
    await show();
    fireEvent.click(screen.getByRole("button", { name: "Unread" }));
    fireEvent.click(name(2));
    await waitFor(() => expect(reads()).toEqual([2]));
    await settle();
    expect(name(2)).toBeInTheDocument();
    fireEvent.keyDown(name(2), { key: "ArrowDown" });
    await waitFor(() => expect(detailTitle()).toBe("Note 3"));
    expect(name(2)).toBeInTheDocument();
  });
});

describe("a narrow panel", () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      width: 600,
      height: 500,
      top: 0,
      left: 0,
      right: 600,
      bottom: 500,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);
  });

  it("shows the list alone, and a picked one in its place with Back", async () => {
    await show();
    expect(screen.queryByText("Select a notification to view details")).toBeNull();
    fireEvent.click(name(4));
    await waitFor(() => expect(detailTitle()).toBe("Note 4"));
    expect(list().parentElement).toHaveClass("hidden");

    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      cb(0);
      return 0;
    });
    fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
    expect(list().parentElement).not.toHaveClass("hidden");
    expect(detailTitle()).toBeNull();
    // Still marked, and the keyboard is back on it.
    expect(name(4)).toHaveAttribute("aria-current", "true");
    expect(document.activeElement).toBe(name(4));
  });

  it("moves the mark with the arrows without opening or reading, and Enter opens", async () => {
    await show();
    fireEvent.keyDown(name(1), { key: "ArrowDown" });
    await waitFor(() => expect(name(1)).toHaveAttribute("aria-current", "true"));
    fireEvent.keyDown(name(1), { key: "ArrowDown" });
    await waitFor(() => expect(name(2)).toHaveAttribute("aria-current", "true"));
    expect(reads()).toEqual([]);
    expect(detailTitle()).toBeNull();
    // Enter presses the focused name, which opens it.
    fireEvent.click(name(2));
    await waitFor(() => expect(detailTitle()).toBe("Note 2"));
    expect(reads()).toEqual([2]);
  });
});

// A failed read is not an empty inbox.
describe("when the list cannot be read", () => {
  const failReads = () => {
    const answer = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (command: string, args?: { id?: number }) => {
      if (command === "list_notifications") throw { kind: "Database", message: "database is locked" };
      return answer(command, args);
    });
    return () => invoke.mockImplementation(answer);
  };

  it("says so with Try again instead of No notifications yet, and loads on Try again", async () => {
    const heal = failReads();
    render(
      <Provider store={createStore()}>
        <Notifications />
      </Provider>,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load notifications.");
    expect(screen.queryByText("No notifications yet")).not.toBeInTheDocument();
    heal();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findAllByRole("button", { name: /Note 6$/ });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps the list it had and says the refresh failed", async () => {
    const store = createStore();
    render(
      <Provider store={store}>
        <Notifications />
      </Provider>,
    );
    await screen.findAllByRole("button", { name: /Note 6$/ });
    failReads();
    const { refreshNotificationsAtom } = await import("../notificationStore");
    await act(async () => {
      await store.set(refreshNotificationsAtom);
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't refresh notifications.");
    expect(name(6)).toBeInTheDocument();
  });

  it("says it could not load, not that notifications are off, when the categories cannot be read", async () => {
    const answer = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (command: string, args?: { id?: number }) => {
      if (command === "get_local_enabled_notification_types") throw { kind: "Database", message: "database is locked" };
      return answer(command, args);
    });
    render(
      <Provider store={createStore()}>
        <Notifications />
      </Provider>,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load notifications.");
    expect(screen.queryByText("Notifications are off")).not.toBeInTheDocument();
    invoke.mockImplementation(answer);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findAllByRole("button", { name: /Note 6$/ });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
