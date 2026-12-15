// Saving email notification settings: a non-billing screen on the same API
// client as billing, whose session errors now arrive as `SessionRejected` /
// `KeychainUnavailable` instead of `Api` / a plain error.
//
// Mounts the REAL Notifications settings section with its queries, the
// mutation and the real toaster; only the IPC boundary and the signed-in
// session are stubbed. The payloads are the shared fixture that
// `src-tauri/tests/billing_error_journey.rs` proves the real
// `update_notification_settings` command sends.

import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Provider as JotaiProvider, createStore } from "jotai";
import { Toaster } from "sonner";

import ipc from "@/components/page-sections/billing/__tests__/fixtures/billingPaymentIpc.json";

const h = await vi.hoisted(async () => {
  const { makeTauriMock } = await import("@/app/lib/test-utils/tauriMock");
  return { tauri: makeTauriMock() };
});
vi.mock("@tauri-apps/api/core", () => h.tauri.core);
vi.mock("@tauri-apps/api/event", () => h.tauri.event);
vi.mock("@/app/lib/wallet-auth-context", () => ({
  useWalletAuth: () => ({
    polkadotAddress: "5Account",
    oauthSession: { provider: "google", token: "tok" },
  }),
}));
const { tauri } = h;

import NotificationSection from "../NotificationSection";

const SAVED = {
  email_enabled: true,
  low_credit_alerts: true,
  zero_balance_alerts: true,
  file_status_updates: true,
  marketing_emails: false,
};

function openSettings() {
  tauri.onInvoke("get_notification_settings", () => SAVED);
  tauri.onInvoke("get_local_notification_preferences", () => [
    { id: "sync", label: "Sync", description: "Sync updates", enabled: true },
  ]);
  // The bell's own reads, refreshed after a save.
  tauri.onInvoke("get_local_enabled_notification_types", () => ["sync"]);
  tauri.onInvoke("list_notifications", () => []);
  tauri.onInvoke("get_unread_count", () => 0);
  tauri.setInvokeFallback(() => null);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <JotaiProvider store={createStore()}>
      <QueryClientProvider client={client}>
        <Toaster />
        <NotificationSection />
      </QueryClientProvider>
    </JotaiProvider>,
  );
}

async function turnOnMarketingAndSave() {
  openSettings();
  const marketing = await screen.findByRole("checkbox", { name: "Marketing emails & newsletter" });
  await waitFor(() => expect(marketing).not.toBeDisabled());
  fireEvent.click(marketing);
  fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
}

// The section fades in through react-intersection-observer; jsdom has no
// IntersectionObserver, so it gets an inert one (the fade is not under test).
class InertIntersectionObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}

beforeEach(() => {
  tauri.reset();
  vi.stubGlobal("IntersectionObserver", InertIntersectionObserver);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Saving email notification settings", () => {
  it("saves and says so", async () => {
    tauri.onInvoke("update_notification_settings", (args) => ({
      ...SAVED,
      ...(args as { settings: object }).settings,
    }));
    await turnOnMarketingAndSave();

    expect(await screen.findByText("Notification settings saved")).toBeInTheDocument();
    expect(tauri.core.invoke).toHaveBeenCalledWith(
      "update_notification_settings",
      expect.objectContaining({ settings: expect.objectContaining({ marketing_emails: true }) }),
    );
  });

  it.each([
    ["the session expired", ipc.sessionRejected],
    ["the keychain is locked", ipc.keychainLocked],
    ["the server failed", ipc.serverError],
  ])("shows the screen's own sentence, never a raw error, when %s", async (_why, err) => {
    tauri.onInvoke("update_notification_settings", () => {
      throw err;
    });
    await turnOnMarketingAndSave();

    expect(await screen.findByText("Failed to save notification settings")).toBeInTheDocument();
    expect(screen.queryByText(/API error/)).toBeNull();
    expect(screen.queryByText("Notification settings saved")).toBeNull();
  });
});
