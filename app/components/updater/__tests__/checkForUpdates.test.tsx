import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, waitFor } from "@testing-library/react";
import { Provider, createStore } from "jotai";

const updates = vi.hoisted(() => ({ checkForUpdate: vi.fn(), noteUpdatePrompted: vi.fn() }));
vi.mock("@/lib/tauri/updates", () => updates);
const db = vi.hoisted(() => ({ addNotification: vi.fn(), updateNotificationExists: vi.fn() }));
vi.mock("@/lib/helpers/notificationsDb", () => db);
const toast = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/components/page-sections/notifications/notificationStore", async () => {
  const { atom } = await import("jotai");
  return { refreshUnreadCountAtom: atom(null, () => undefined) };
});

import { checkForUpdates } from "../checkForUpdates";
import UpdateChecker from "../UpdateChecker";
import {
  closeUpdateDialog,
  updateCheckCompleteAtom,
  updateDialogOpenAtom,
  updateStore,
} from "../updateStore";

const isOpen = () => updateStore.get(updateDialogOpenAtom);

beforeEach(() => {
  vi.clearAllMocks();
  closeUpdateDialog();
  updates.checkForUpdate.mockResolvedValue({ version: "0.6.30", notes: "Faster links" });
  db.updateNotificationExists.mockResolvedValue(false);
});

describe("checkForUpdates", () => {
  it("opens the dialog and puts the version in the bell once", async () => {
    await checkForUpdates();
    expect(isOpen()).toBe(true);
    expect(db.addNotification).toHaveBeenCalledTimes(1);
    expect(updates.noteUpdatePrompted).toHaveBeenCalledWith("0.6.30");

    closeUpdateDialog();
    db.updateNotificationExists.mockResolvedValue(true);
    await checkForUpdates();
    expect(isOpen()).toBe(true);
    expect(db.addNotification).toHaveBeenCalledTimes(1);
  });

  it("does nothing when the app is up to date", async () => {
    updates.checkForUpdate.mockResolvedValue(null);
    await checkForUpdates();
    expect(isOpen()).toBe(false);
    expect(db.addNotification).not.toHaveBeenCalled();
  });

  it("shows Rust's own words when a check the person started is refused", async () => {
    updates.checkForUpdate.mockRejectedValue({ kind: "Updater", message: "Get it from the release page." });
    await checkForUpdates({ userStarted: true });
    expect(isOpen()).toBe(false);
    expect(toast.error).toHaveBeenCalledWith(
      "Update failed",
      expect.objectContaining({ description: "Get it from the release page." }),
    );
  });

  // Offline at launch, or Rust's hourly check: nobody asked, so nothing red.
  it("says nothing when a background check fails", async () => {
    updates.checkForUpdate.mockRejectedValue({ message: "offline" });
    await checkForUpdates();
    expect(isOpen()).toBe(false);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("puts the update in the bell in sentence case", async () => {
    await checkForUpdates();
    expect(db.addNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        notificationTitleText: "Update available",
        notificationLinkText: "Install update",
        notificationLink: "Install Update",
      }),
    );
  });
});

// The splash waits for this, so it has to be said whatever the check found.
it("UpdateChecker says the check is over even when it failed", async () => {
  updates.checkForUpdate.mockRejectedValue({ message: "offline" });
  const store = createStore();
  render(
    <Provider store={store}>
      <UpdateChecker />
    </Provider>,
  );
  expect(store.get(updateCheckCompleteAtom)).toBe(false);
  await waitFor(() => expect(store.get(updateCheckCompleteAtom)).toBe(true));
});
