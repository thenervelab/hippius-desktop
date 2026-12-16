// Every switch saves as it changes; the link emails have their own test.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";

const h = vi.hoisted(() => ({
  prefs: {
    preferences: [] as { id: string; label: string; description: string; enabled: boolean }[],
    loading: false,
    loadPreferences: vi.fn(),
    savePreferences: vi.fn(),
  },
  email: {
    settings: undefined as Record<string, boolean> | undefined,
    error: null as unknown,
    refetch: vi.fn(),
    updateSettings: vi.fn(),
    isUpdating: false,
  },
  session: { token: "t", provider: "google" } as { token: string; provider: string } | null,
}));
vi.mock("@/app/lib/hooks/useNotificationPreferences", () => ({ useNotificationPreferences: () => h.prefs }));
vi.mock("@/lib/hooks/api/useNotificationSettings", () => ({ default: () => h.email }));
vi.mock("@/lib/wallet-auth-context", () => ({ useWalletAuth: () => ({ oauthSession: h.session }) }));
vi.mock("@/components/page-sections/notifications/notificationStore", async () => {
  const { atom } = await import("jotai");
  return {
    refreshEnabledTypesAtom: atom(null, async () => undefined),
    refreshNotificationsAtom: atom(null, async () => undefined),
  };
});
vi.mock("../ShareLinkEmailsSetting", () => ({ default: () => null }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import NotificationSection from "../NotificationSection";

const EMAIL = {
  email_enabled: true,
  low_credit_alerts: true,
  zero_balance_alerts: true,
  file_status_updates: true,
  marketing_emails: false,
};

beforeEach(() => {
  vi.clearAllMocks();
  h.prefs.preferences = [
    { id: "credits", label: "Credits", description: "Notifications for account credits", enabled: true },
    { id: "files", label: "Files", description: "Notifications for file operations", enabled: true },
  ];
  h.prefs.loading = false;
  h.prefs.savePreferences.mockResolvedValue(true);
  h.email.settings = { ...EMAIL };
  h.email.error = null;
  h.email.updateSettings.mockResolvedValue(undefined);
  h.session = { token: "t", provider: "google" };
});

const toggle = (name: string) => screen.getByRole("switch", { name });

describe("notification settings", () => {
  it("saves each switch as it changes, with nothing to press after it", async () => {
    render(<NotificationSection />);
    expect(screen.queryByRole("button")).toBeNull();

    fireEvent.click(toggle("Drive notifications"));
    expect(toggle("Drive notifications")).toHaveAttribute("aria-checked", "false");
    await waitFor(() => expect(h.prefs.savePreferences).toHaveBeenCalledWith({ credits: true, files: false }));
    expect(h.email.updateSettings).not.toHaveBeenCalled();

    fireEvent.click(toggle("Marketing emails & newsletter"));
    await waitFor(() => expect(h.email.updateSettings).toHaveBeenCalledWith({ ...EMAIL, marketing_emails: true }));
    expect(h.prefs.savePreferences).toHaveBeenCalledTimes(1);
  });

  it("puts a switch back and says so when the save is refused", async () => {
    h.prefs.savePreferences.mockResolvedValue(false);
    h.email.updateSettings.mockRejectedValue(new Error("offline"));
    render(<NotificationSection />);

    fireEvent.click(toggle("Drive notifications"));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(toggle("Drive notifications")).toHaveAttribute("aria-checked", "true");

    fireEvent.click(toggle("Email notifications"));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2));
    expect(toggle("Email notifications")).toHaveAttribute("aria-checked", "true");
  });

  it("switches each email off, with the reason, while all of them are off", () => {
    h.email.settings = { ...EMAIL, email_enabled: false };
    render(<NotificationSection />);
    const alerts = toggle("Low account balance alerts");
    expect(alerts).toBeDisabled();
    expect(alerts).toHaveAttribute("aria-checked", "false");
    expect(screen.getAllByText("Turn on \u201cEmail notifications\u201d first.")).toHaveLength(3);
  });

  // Saving then would send a stand-in and turn every email off.
  it("has no email switch to flip until the email settings were read", () => {
    h.email.settings = undefined;
    h.email.error = new Error("offline");
    render(<NotificationSection />);
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load your email settings.");
    expect(screen.queryByRole("switch", { name: "Email notifications" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(h.email.refetch).toHaveBeenCalled();
  });

  it("offers Try again when the in-app settings could not be read", () => {
    h.prefs.preferences = [];
    render(<NotificationSection />);
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load your notification settings.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(h.prefs.loadPreferences).toHaveBeenCalled();
  });

  it("asks an access-key account to sign in for emails", () => {
    h.session = { token: "t", provider: "mnemonic" };
    render(<NotificationSection />);
    expect(screen.getByText(/Sign in with Apple, Google or GitHub/)).toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: "Email notifications" })).toBeNull();
  });
});
