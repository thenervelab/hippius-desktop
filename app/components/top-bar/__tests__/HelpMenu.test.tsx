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
  // Help (the same name as the sidebar's and the page's), the docs, then the
  // shortcuts list. One line each: no helper text under the names.
  it("offers Help, Docs and Keyboard shortcuts, one line each", () => {
    const menu = openMenu();
    const items = within(menu).getAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "Help",
      "Docs (opens in your browser)",
      "Keyboard shortcuts",
    ]);
  });

  // Help is this app's own Help page, not a web page.
  it("opens the Help page for Help", () => {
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

  it("lists the keyboard shortcuts in a dialog", async () => {
    const menu = openMenu();
    fireEvent.click(within(menu).getAllByRole("menuitem")[2]);
    const dialog = await screen.findByRole("dialog", { name: "Keyboard shortcuts" });
    expect(within(dialog).getByText("Search files")).toBeInTheDocument();
    expect(within(dialog).getByText("Rename")).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
    expect(openAppLink).not.toHaveBeenCalled();
  });
});
