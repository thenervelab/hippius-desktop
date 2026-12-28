import { describe, it, expect, vi, beforeEach } from "vitest";

// notificationStore imports `invoke` at module load for a dev-only debug helper.
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

// Drive the refresh atom against mocked Rust helpers so the tests assert the
// frontend never needs an address to load notifications.
const getEnabledNotificationTypes = vi.fn();
const listNotifications = vi.fn();
const unreadCount = vi.fn();
vi.mock("@/app/lib/helpers/notificationsDb", () => ({
  getEnabledNotificationTypes: (...a: unknown[]) => getEnabledNotificationTypes(...a),
  listNotifications: (...a: unknown[]) => listNotifications(...a),
  unreadCount: (...a: unknown[]) => unreadCount(...a),
  markRead: vi.fn(),
  markUnread: vi.fn(),
  markAllRead: vi.fn(),
}));

import { createStore } from "jotai";
import {
  buildNotificationView,
  enabledNotificationTypesAtom,
  markReadAtom,
  refreshEnabledTypesAtom,
  refreshNotificationsAtom,
  notificationsAtom,
  notificationsLoadFailedAtom,
  unreadCountAtom,
} from "../notificationStore";
import { markRead as markReadInDb, type NotificationRow } from "@/app/lib/helpers/notificationsDb";

const row = (over: Partial<NotificationRow> = {}): NotificationRow => ({
  id: 1,
  userAddress: "5CRyFwmSHJC7EeGLGbU1G8ycuoxu8sQxExhfBhkwNPtQU5n2",
  notificationType: "Files",
  notificationSubtype: "FileSyncError-2026-06-09T07:06:56.224Z",
  titleText: "Sync Failed",
  description: "",
  linkText: "",
  link: "",
  isUnread: true,
  creationTime: 1717000000000,
  isDeleted: false,
  deletedAt: null,
  releaseNotes: null,
  ...over,
});

describe("buildNotificationView", () => {
  it("keeps rows whose type is enabled and tallies the unread count", () => {
    const { notifications, unreadCount } = buildNotificationView(
      [row({ id: 1, isUnread: true }), row({ id: 2, isUnread: false })],
      ["Files", "Credits"],
    );
    expect(notifications.map((n) => n.id)).toEqual([1, 2]);
    expect(unreadCount).toBe(1);
  });

  it("always shows Hippius system rows even when nothing is enabled", () => {
    const { notifications } = buildNotificationView(
      [row({ id: 5, notificationType: "Hippius", notificationSubtype: "Welcome" })],
      [],
    );
    expect(notifications.map((n) => n.id)).toEqual([5]);
  });

  it("drops rows whose category is not enabled", () => {
    const { notifications } = buildNotificationView(
      [row({ id: 7, notificationType: "Credits" })],
      ["Files"],
    );
    expect(notifications).toHaveLength(0);
  });
});

describe("refreshNotificationsAtom", () => {
  beforeEach(() => {
    getEnabledNotificationTypes.mockReset();
    listNotifications.mockReset();
    unreadCount.mockReset();
  });

  // Regression: the bell rendered "Nothing here" while the database held rows
  // because the refresh short-circuited whenever the frontend address atom was
  // falsy. Rust scopes the read to the session account, so the refresh must run
  // and populate the list/badge with NO frontend address present.
  it("loads notifications from Rust without any frontend address being set", async () => {
    getEnabledNotificationTypes.mockResolvedValue(["Files"]);
    listNotifications.mockResolvedValue([row({ id: 11, isUnread: true })]);
    unreadCount.mockResolvedValue(1);

    const store = createStore();
    await store.set(refreshNotificationsAtom);

    expect(listNotifications).toHaveBeenCalledWith(1000);
    expect(store.get(notificationsAtom).map((n) => n.id)).toEqual([11]);
    expect(store.get(unreadCountAtom)).toBe(1);
  });

  // Regression: the badge counted unread rows within the 100-row list fetch,
  // so with >100 unread in the DB the bell read lower than the tray popover
  // (97 vs 99+). The badge must come from Rust's full-table get_unread_count.
  it("uses the full DB unread count, not the tally of the fetched window", async () => {
    getEnabledNotificationTypes.mockResolvedValue(["Files"]);
    listNotifications.mockResolvedValue([row({ id: 11, isUnread: true })]);
    unreadCount.mockResolvedValue(142);

    const store = createStore();
    await store.set(refreshNotificationsAtom);

    expect(store.get(unreadCountAtom)).toBe(142);
  });

  it("falls back to the in-window unread tally when the count IPC fails", async () => {
    getEnabledNotificationTypes.mockResolvedValue(["Files"]);
    listNotifications.mockResolvedValue([
      row({ id: 11, isUnread: true }),
      row({ id: 12, isUnread: true }),
      row({ id: 13, isUnread: false }),
    ]);
    unreadCount.mockRejectedValue(new Error("ipc down"));

    const store = createStore();
    await store.set(refreshNotificationsAtom);

    expect(store.get(unreadCountAtom)).toBe(2);
  });
});

// A failed read is not an empty inbox: what was shown stays, and it is said.
describe("refreshNotificationsAtom when the list cannot be read", () => {
  beforeEach(() => {
    getEnabledNotificationTypes.mockReset();
    listNotifications.mockReset();
    unreadCount.mockReset();
  });

  it("keeps the list and the badge, and marks the read as failed", async () => {
    getEnabledNotificationTypes.mockResolvedValue(["Files"]);
    listNotifications.mockResolvedValueOnce([row({ id: 11, isUnread: true })]);
    unreadCount.mockResolvedValue(1);
    const store = createStore();
    await store.set(refreshNotificationsAtom);

    listNotifications.mockResolvedValueOnce(null);
    await store.set(refreshNotificationsAtom);
    expect(store.get(notificationsAtom).map((n) => n.id)).toEqual([11]);
    expect(store.get(unreadCountAtom)).toBe(1);
    expect(store.get(notificationsLoadFailedAtom)).toBe(true);

    listNotifications.mockResolvedValueOnce([]);
    await store.set(refreshNotificationsAtom);
    expect(store.get(notificationsAtom)).toEqual([]);
    expect(store.get(notificationsLoadFailedAtom)).toBe(false);
  });

  it("keeps the list and its categories when the categories cannot be read", async () => {
    getEnabledNotificationTypes.mockResolvedValueOnce(["Files"]);
    listNotifications.mockResolvedValue([row({ id: 11, isUnread: true })]);
    unreadCount.mockResolvedValue(1);
    const store = createStore();
    await store.set(refreshNotificationsAtom);

    getEnabledNotificationTypes.mockResolvedValueOnce(null);
    await store.set(refreshNotificationsAtom);
    expect(store.get(enabledNotificationTypesAtom)).toEqual(["Files"]);
    expect(store.get(notificationsAtom).map((n) => n.id)).toEqual([11]);
    expect(store.get(notificationsLoadFailedAtom)).toBe(true);

    getEnabledNotificationTypes.mockResolvedValueOnce(null);
    await store.set(refreshEnabledTypesAtom);
    expect(store.get(enabledNotificationTypesAtom)).toEqual(["Files"]);
  });
});

describe("markReadAtom", () => {
  it("shows the notification as read before the write finishes", async () => {
    const store = createStore();
    store.set(notificationsAtom, buildNotificationView([row({ id: 7, isUnread: true })], ["Files"]).notifications);
    let finish: () => void = () => undefined;
    vi.mocked(markReadInDb).mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
    unreadCount.mockResolvedValue(0);

    const pending = store.set(markReadAtom, 7);
    expect(store.get(notificationsAtom)[0].unread).toBe(false);
    finish();
    await pending;
    expect(store.get(unreadCountAtom)).toBe(0);
  });

  it("puts it back as unread when the write fails", async () => {
    const store = createStore();
    store.set(notificationsAtom, buildNotificationView([row({ id: 7, isUnread: true })], ["Files"]).notifications);
    vi.mocked(markReadInDb).mockRejectedValueOnce(new Error("no"));

    await expect(store.set(markReadAtom, 7)).rejects.toThrow("no");
    expect(store.get(notificationsAtom)[0].unread).toBe(true);
  });
});
