// In-app and email notifications are saved together, with Save changes; the
// link emails under them save by themselves (their own test).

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

const save = () => screen.getByRole("button", { name: "Save changes" });
const toggle = (name: string) => screen.getByRole("switch", { name });

describe("notification settings", () => {
  it("saves nothing until Save changes, and says there is something to save", async () => {
    render(<NotificationSection />);
    expect(save()).toBeDisabled();

    fireEvent.click(toggle("Drive notifications"));
    fireEvent.click(toggle("Marketing emails & newsletter"));
    expect(screen.getByRole("status")).toHaveTextContent("You have unsaved changes.");
    expect(h.prefs.savePreferences).not.toHaveBeenCalled();

    fireEvent.click(save());
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(h.prefs.savePreferences).toHaveBeenCalledWith({ credits: true, files: false });
    expect(h.email.updateSettings).toHaveBeenCalledWith({ ...EMAIL, marketing_emails: true });
  });

  it("puts everything back on Cancel", () => {
    render(<NotificationSection />);
    fireEvent.click(toggle("Drive notifications"));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(toggle("Drive notifications")).toHaveAttribute("aria-checked", "true");
    expect(save()).toBeDisabled();
  });

  // Saving then sent the empty stand-in, which turned every email off.
  it("never writes email settings it could not read", async () => {
    h.email.settings = undefined;
    h.email.error = new Error("offline");
    render(<NotificationSection />);
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load your email settings.");

    fireEvent.click(toggle("Drive notifications"));
    fireEvent.click(save());
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(h.email.updateSettings).not.toHaveBeenCalled();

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
    expect(screen.getByText(/Sign in with Google, GitHub, or Email/)).toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: "Email notifications" })).toBeNull();
  });
});
