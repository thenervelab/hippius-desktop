// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Provider } from "jotai";

const ADDRESS = "5HHap2Pe1234567890abcdefghijklmnopqrstuvwxyzqFQkYdsT";

const auth = vi.hoisted(() => ({
  current: {} as Record<string, unknown>,
}));
vi.mock("@/lib/wallet-auth-context", () => ({ useWalletAuth: () => auth.current }));

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));

const openAppLink = vi.fn<(url: string) => Promise<void>>(() => Promise.resolve());
vi.mock("@/app/lib/utils/links", () => ({ openAppLink: (url: string) => openAppLink(url) }));

const channel = vi.hoisted(() => ({ value: "production" as string }));
vi.mock("@/lib/tauri/updates", () => ({
  currentReleaseChannel: () => Promise.resolve(channel.value),
}));

import ProfileCard, { OPEN_DRIVE_WEB_LABEL } from "../ProfileCard";
import { AppThemeProvider } from "@/app/lib/theme-context";
import { DRIVE_ORIGIN } from "@/app/lib/driveOrigin";

function openMenu() {
  render(
    <Provider>
      <AppThemeProvider>
        <ProfileCard />
      </AppThemeProvider>
    </Provider>,
  );
  fireEvent.keyDown(screen.getByRole("button", { name: "Open account menu" }), { key: "Enter" });
  return screen.getByRole("menu");
}

const labels = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole("menuitem")
    .map((item) => item.textContent);

beforeEach(() => {
  auth.current = {
    oauthSession: { provider: "google", email: "a@b.com", username: "Ahmad", substrateAddress: ADDRESS },
    polkadotAddress: null,
    logout: vi.fn(),
  };
  channel.value = "production";
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
  });
});

afterEach(() => {
  cleanup();
  push.mockClear();
  openAppLink.mockClear();
});

describe("the account row from the keyboard", () => {
  it("draws the accent ring around the row when Tab reaches it", () => {
    render(
      <Provider>
        <AppThemeProvider>
          <ProfileCard />
        </AppThemeProvider>
      </Provider>,
    );
    const trigger = screen.getByRole("button", { name: "Open account menu" });
    // The ring is on the row's pill, not the browser's clipped outline.
    expect(trigger.className).toContain("outline-none");
    const pill = trigger.querySelector("span[aria-hidden]");
    expect(pill?.className).toContain("group-focus-visible:ring-2");
    expect(pill?.className).toContain("group-focus-visible:ring-drive-accent");
  });
});

describe("the account menu, as the Drive web app has it", () => {
  // Who, Theme, Settings, the other place your Drive opens, then Sign out.
  // Check for updates and the beta lane are app settings: Settings, Updates.
  it("lists its rows in the Drive web app's order, with no app update items", async () => {
    const menu = openMenu();
    await waitFor(() => expect(labels(menu)).toContain("Sign out"));
    expect(labels(menu)).toEqual(["Settings", OPEN_DRIVE_WEB_LABEL, "Sign out"]);
    expect(menu).not.toHaveTextContent("Check for updates");
    expect(menu).not.toHaveTextContent(/Explore beta|Leave beta/);
    expect(within(menu).getByRole("radiogroup", { name: "Theme" })).toBeInTheDocument();
  });

  // The address and Documentation moved out: Settings, Security has the
  // address, and the top bar's "?" has the docs.
  it("shows no address, Hipstats or Documentation", () => {
    const menu = openMenu();
    expect(menu).not.toHaveTextContent(ADDRESS.slice(0, 8));
    expect(menu).not.toHaveTextContent("Hipstats");
    expect(menu).not.toHaveTextContent("Documentation");
  });

  it("names the account and its email at the top", () => {
    const menu = openMenu();
    const head = within(menu).getByTestId("account-menu-identity");
    expect(head).toHaveTextContent("Ahmad");
    expect(head).toHaveTextContent("a@b.com");
  });

  // An access key account has no name or email: it says what it is rather
  // than showing the address.
  it("calls an access key account what it is", () => {
    auth.current = { oauthSession: null, polkadotAddress: ADDRESS, logout: vi.fn() };
    const menu = openMenu();
    expect(within(menu).getByTestId("account-menu-identity")).toHaveTextContent("Access key account");
  });

  // Staging builds open the staging Drive: the origin follows the build.
  it("opens this build's Drive web app in the browser", () => {
    const menu = openMenu();
    fireEvent.click(within(menu).getByRole("menuitem", { name: OPEN_DRIVE_WEB_LABEL }));
    expect(openAppLink).toHaveBeenCalledWith(DRIVE_ORIGIN);
  });

  it("opens Settings in the app", () => {
    const menu = openMenu();
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Settings" }));
    expect(push).toHaveBeenCalledWith("/settings");
  });
});
