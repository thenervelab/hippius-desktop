import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom";
import { EMPTY_SNAPSHOT } from "@/app/lib/types/syncSnapshot";
import type { TrayMenuData } from "@/app/lib/tray/useTrayPanelData";

// The popover's header balance and footer account chip, rendered from what
// `get_tray_menu_data` returns. The data hook is stubbed so each test seeds
// the menu payload directly; everything else the page invokes is inert.

const ADDRESS = "5CPQ46eGx7nRkTyY2pV9wH3aLmZcQ1uS8bDfJ4kN6tWqFdJ";

let menu: TrayMenuData | null = null;

// The rows' link state has its own tests (useTrayShareLinks.test.tsx).
vi.mock("@/app/lib/tray/useTrayShareLinks", () => ({
  useTrayShareLinks: () => ({ linksFor: () => [], reload: () => undefined }),
}));
vi.mock("@/app/lib/tray/useTrayLinkActivity", () => ({
  useTrayLinkActivity: () => [],
}));
vi.mock("@/app/lib/tray/useTrayPanelData", () => ({
  useTrayPanelData: () => ({
    menu,
    feed: [],
    captures: [],
    snapshot: EMPTY_SNAPSHOT,
    blockNumber: 7792047,
    isConnected: true,
    unreadCount: 0,
    chatUnread: 0,
    loading: false,
  }),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(() => Promise.resolve(undefined)),
}));
vi.mock("@tauri-apps/api/event", () => ({
  emit: vi.fn(() => Promise.resolve()),
}));
vi.mock("@tauri-apps/api/window", () => ({
  Window: { getByLabel: vi.fn(() => Promise.resolve(null)) },
}));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: () => Promise.resolve(() => {}) }),
}));
// The identicon is a client-only dynamic import; it says nothing here.
vi.mock("next/dynamic", () => ({ default: () => () => null }));

import TrayPanelPage from "../page";

function seed(overrides: Partial<TrayMenuData>) {
  menu = {
    loggedIn: true,
    credits: 0.36,
    balance: "0.36",
    accountLabel: null,
    substrateAddress: ADDRESS,
    sessionReady: true,
    ...overrides,
  };
}

describe("tray popover header balance", () => {
  beforeEach(() => seed({}));

  it("reads as a dollar balance, not a credit count", () => {
    render(<TrayPanelPage />);
    expect(screen.getByText("Balance")).toBeInTheDocument();
    expect(screen.queryByText(/credits/i)).not.toBeInTheDocument();
    expect(screen.getByTestId("tray-balance")).toHaveTextContent("$0.36");
  });

  it("uses a '.' decimal whatever the locale, like the file sizes", () => {
    // `toLocaleString` gave "0,36" on a French machine.
    const spy = vi
      .spyOn(Number.prototype, "toLocaleString")
      .mockImplementation(function (this: number) {
        return String(this).replace(".", ",");
      });
    try {
      seed({ balance: "1660.6" });
      render(<TrayPanelPage />);
      expect(screen.getByTestId("tray-balance")).toHaveTextContent("$1,660.60");
    } finally {
      spy.mockRestore();
    }
  });

  it("shows a dash, not $0.00, while the balance is unknown", () => {
    seed({ balance: null, credits: null });
    render(<TrayPanelPage />);
    expect(screen.getByTestId("tray-balance")).toHaveTextContent("—");
  });
});

describe("tray popover header name", () => {
  beforeEach(() => seed({}));

  // The main sidebar's lockup: the tile with the mark, "Hippius", "Drive".
  it("names the app beside the logo, on one line, before the balance", () => {
    render(<TrayPanelPage />);
    const header = screen.getByRole("banner");
    const name = within(header).getByText("Hippius");
    const tile = header.querySelector("svg")?.parentElement;
    const words = name.parentElement;
    expect(words).toHaveTextContent("HippiusDrive");
    // One row: the tile and the words are siblings in the same flex line.
    expect(words?.previousElementSibling).toBe(tile);
    expect(words?.parentElement).toHaveClass("flex", "items-center");
    expect(words).toHaveClass("whitespace-nowrap");
    expect(
      name.compareDocumentPosition(screen.getByTestId("tray-balance")) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  // The window is a fixed 460px. A long balance with the chat and bell
  // badges must never push the balance or the menu out of it: the name is
  // the part that gives way, and the pill never shrinks.
  it("lets the name give way before the balance pill does", () => {
    seed({ balance: "-12345678.91" });
    render(<TrayPanelPage />);
    const name = within(screen.getByRole("banner")).getByText("Hippius");
    expect(name).toHaveClass("min-w-0", "truncate");
    expect(name.parentElement).toHaveClass("min-w-0", "overflow-hidden");
    expect(name.parentElement?.parentElement).toHaveClass("min-w-0");
    const pill = screen.getByTestId("tray-balance").closest(".rounded-xl");
    expect(pill).toHaveClass("shrink-0");
    expect(within(pill as HTMLElement).getByRole("button", { name: "More" })).toBeInTheDocument();
  });

  // --drive-text and the tile's colours are set for light and for dark, so
  // neither word nor mark can keep the light theme's colour in the dark.
  it("takes its colours from the theme, not from one mode", () => {
    render(<TrayPanelPage />);
    const header = screen.getByRole("banner");
    expect(within(header).getByText("Hippius")).toHaveClass("text-drive-text");
    expect(within(header).getByText("Drive")).toHaveClass("text-drive-wordmark");
    expect(header.querySelector("svg")?.parentElement).toHaveClass("bg-drive-accent", "text-drive-on-accent");
  });
});

describe("tray popover account chip", () => {
  it("leads an OAuth account with its email, the SS58 underneath, no block", () => {
    seed({ accountLabel: "ahmad@example.com" });
    render(<TrayPanelPage />);
    expect(screen.getByTitle("ahmad@example.com")).toBeInTheDocument();
    expect(screen.getByTitle(ADDRESS)).toBeInTheDocument();
    expect(screen.queryByText(/7792047/)).not.toBeInTheDocument();
  });

  it("keeps the address and live block for an access-key account", () => {
    seed({ accountLabel: null });
    render(<TrayPanelPage />);
    expect(screen.getByText("5CPQ46…qFdJ")).toBeInTheDocument();
    expect(screen.getByText(/7792047/)).toBeInTheDocument();
  });
});
