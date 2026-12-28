// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ADDRESS = "5HHap2Pe1234567890abcdefghijklmnopqrstuvwxyzqFQkYdsT";

const auth = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock("@/app/lib/wallet-auth-context", () => ({ useWalletAuth: () => auth.current }));

const openAppLink = vi.fn<(url: string) => Promise<void>>(() => Promise.resolve());
vi.mock("@/app/lib/utils/links", () => ({ openAppLink: (url: string) => openAppLink(url) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import AccountAddressSetting, { hipstatsAccountUrl } from "../AccountAddressSetting";

const writeText = vi.fn(() => Promise.resolve());

beforeEach(() => {
  auth.current = { oauthSession: { provider: "google", substrateAddress: ADDRESS }, polkadotAddress: null };
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
});

afterEach(() => {
  cleanup();
  writeText.mockClear();
  openAppLink.mockClear();
});

// The address left the account menu for Settings, as on the Drive web app:
// there it is an identifier to copy, not something to send tokens to.
describe("the account address in Settings", () => {
  it("copies the whole address", async () => {
    render(<AccountAddressSetting />);
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(ADDRESS));
    expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();
  });

  it("opens the account on Hipstats in the browser", () => {
    render(<AccountAddressSetting />);
    fireEvent.click(screen.getByRole("button", { name: "View on Hipstats" }));
    expect(openAppLink).toHaveBeenCalledWith(hipstatsAccountUrl(ADDRESS));
    expect(hipstatsAccountUrl(ADDRESS)).toBe(`https://hipstats.com/accounts/${ADDRESS}`);
  });

  // A mnemonic sign-in has no OAuth session but still has an address.
  it("shows an access key account's address too", () => {
    auth.current = { oauthSession: null, polkadotAddress: ADDRESS };
    render(<AccountAddressSetting />);
    expect(screen.getByText(ADDRESS)).toBeInTheDocument();
  });

  it("draws nothing before the address is known", () => {
    auth.current = { oauthSession: null, polkadotAddress: null };
    const { container } = render(<AccountAddressSetting />);
    expect(container).toBeEmptyDOMElement();
  });
});
