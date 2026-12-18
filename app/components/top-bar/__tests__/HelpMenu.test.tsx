import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const openAppLink = vi.fn<(url: string) => Promise<void>>(() => Promise.resolve());
vi.mock("@/app/lib/utils/links", () => ({
  openAppLink: (url: string) => openAppLink(url),
}));

import HelpMenu, { DOCS_URL, SUPPORT_ROUTE } from "../HelpMenu";

afterEach(() => {
  cleanup();
  push.mockClear();
  openAppLink.mockClear();
});

function openMenu() {
  render(<HelpMenu />);
  fireEvent.keyDown(screen.getByRole("button", { name: "Help" }), { key: "Enter" });
  return screen.getByRole("menu", { name: "Help" });
}

describe("the top bar's help menu", () => {
  // The same two entries, words and order as the Drive web app's "?" menu.
  it("offers Support, then Docs", () => {
    const menu = openMenu();
    const items = within(menu).getAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "SupportGet help with your account, billing or a bug.",
      "Docs (opens in your browser)Guides, API reference and setup.",
    ]);
  });

  // Support is this app's own Help page, not a web page.
  it("opens the Help page for Support", () => {
    const menu = openMenu();
    fireEvent.click(within(menu).getAllByRole("menuitem")[0]);
    expect(push).toHaveBeenCalledWith(SUPPORT_ROUTE);
    expect(SUPPORT_ROUTE).toBe("/support");
    expect(openAppLink).not.toHaveBeenCalled();
  });

  it("opens the docs in the browser", () => {
    const menu = openMenu();
    fireEvent.click(within(menu).getAllByRole("menuitem")[1]);
    expect(openAppLink).toHaveBeenCalledWith(DOCS_URL);
    expect(DOCS_URL).toBe("https://docs.hippius.com/");
    expect(push).not.toHaveBeenCalled();
  });
});
