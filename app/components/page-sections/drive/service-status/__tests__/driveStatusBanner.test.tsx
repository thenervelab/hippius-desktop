import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/app/lib/hooks/useDriveServiceStatus", () => ({ useDriveServiceStatus: () => ({ data: undefined }) }));
const overview = { source: "none" as string, overDisplay: null as string | null };
vi.mock("@/app/lib/hooks/api/useStorageOverview", () => ({ useStorageOverview: () => ({ data: overview }) }));
const subscription = { data: undefined as Record<string, unknown> | undefined };
vi.mock("@/app/lib/hooks/api/useDriveSubscription", () => ({ useDriveSubscription: () => subscription }));

import DriveStatusBanner, { StatusBanner } from "../DriveStatusBanner";
import type { DriveStatusBanner as Content } from "../driveStatusBannerState";

const content: Content = {
  tone: "danger",
  title: "You're over your free storage",
  description: "Uploads are paused.",
  action: { label: "Upgrade", href: "/billing" },
};

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe("StatusBanner", () => {
  it("draws nothing when there is nothing to say", () => {
    const { container } = render(<StatusBanner banner={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("says the title, the text and one way to act", () => {
    render(<StatusBanner banner={content} />);
    const banner = screen.getByRole("status");
    expect(banner).toHaveTextContent("You're over your free storage");
    expect(banner).toHaveTextContent("Uploads are paused.");
    expect(screen.getByRole("link", { name: "Upgrade" })).toHaveAttribute("href", "/billing");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("stays away once dismissed, also after a reload", () => {
    const banner = { ...content, dismissKey: "k1" };
    const { unmount } = render(<StatusBanner banner={banner} />);
    fireEvent.click(screen.getByRole("button", { name: /dismiss/i }));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    unmount();
    render(<StatusBanner banner={banner} />);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});

describe("DriveStatusBanner", () => {
  // The capacity decision is Rust's; the banner only reads it.
  it("warns an account with no storage at all, from the storage overview", () => {
    overview.source = "none";
    render(<DriveStatusBanner />);
    expect(screen.getByRole("status")).toHaveTextContent(/no storage/);
  });

  it("says nothing for a plan with room left", () => {
    overview.source = "subscription";
    render(<DriveStatusBanner />);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  // A plan that ended over the free storage: the banner names the day the
  // files over it are deleted, from the subscription's own dates.
  it("names the deletion day once the plan has ended", () => {
    overview.source = "free";
    overview.overDisplay = "4.2 GB over";
    subscription.data = { active: false, period_end: "2026-01-01T12:00:00Z" };
    render(<DriveStatusBanner />);
    expect(screen.getByRole("status")).toHaveTextContent(
      /You have until Jan 31, 2026 to download files or pick a plan\. After that, files over the free 10 GB are deleted\./,
    );
    overview.overDisplay = null;
    subscription.data = undefined;
  });
});
