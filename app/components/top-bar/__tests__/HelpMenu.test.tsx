import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const push = vi.fn();
const nav = vi.hoisted(() => ({ pathname: "/" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), usePathname: () => nav.pathname }));

const openAppLink = vi.fn<(url: string) => Promise<void>>(() => Promise.resolve());
vi.mock("@/app/lib/utils/links", () => ({
  openAppLink: (url: string) => openAppLink(url),
}));

import HelpMenu, { DOCS_URL, SUPPORT_ROUTE } from "../HelpMenu";
import { isOnRoute } from "../isOnRoute";
import "@testing-library/jest-dom";

afterEach(() => {
  nav.pathname = "/";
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

  it("closes the shortcuts dialog from its Close button", async () => {
    const menu = openMenu();
    fireEvent.click(within(menu).getAllByRole("menuitem")[2]);
    const dialog = await screen.findByRole("dialog", { name: "Keyboard shortcuts" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Keyboard shortcuts" })).toBeNull());
  });
});

// The Help page is not in the sidebar, so the "?" shows you are on it.
describe("the help button on the Help page", () => {
  it("is held as pressed on the Help page and the pages under it", () => {
    nav.pathname = "/support";
    const { unmount } = render(<HelpMenu />);
    expect(screen.getByRole("button", { name: "Help" })).toHaveAttribute("data-current");
    unmount();
    nav.pathname = "/support/42";
    render(<HelpMenu />);
    expect(screen.getByRole("button", { name: "Help" })).toHaveAttribute("data-current");
  });

  it("is not pressed anywhere else", () => {
    nav.pathname = "/files";
    render(<HelpMenu />);
    expect(screen.getByRole("button", { name: "Help" })).not.toHaveAttribute("data-current");
  });
});

describe("isOnRoute", () => {
  it("matches the route and pages under it, not a longer name", () => {
    expect(isOnRoute("/support", "/support")).toBe(true);
    expect(isOnRoute("/support/1", "/support")).toBe(true);
    expect(isOnRoute("/supported", "/support")).toBe(false);
    expect(isOnRoute(null, "/support")).toBe(false);
  });
});
