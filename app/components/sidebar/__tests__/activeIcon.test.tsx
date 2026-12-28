import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";

// The icon of the page you are on: the Drive web app's accent blue, and filled
// for Starred's star. Both sidebars, folded or open.

const nav = vi.hoisted(() => ({ pathname: "/files" }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams("section=sync"),
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("react-intersection-observer", () => ({
  InView: ({ children }: { children: (args: { ref: () => void; inView: boolean }) => ReactNode }) =>
    children({ ref: () => {}, inView: true }),
}));
// Each has its own tests and its own IPC; here only the nav list matters.
vi.mock("@/app/components/sidebar/SidebarNewButton", () => ({ default: () => null }));
vi.mock("@/app/components/sidebar/SidebarStorageCard", () => ({ default: () => null }));
vi.mock("@/components/golden-hippo/GoldenHippoProvider", () => ({ useGoldenHippo: () => null }));
vi.mock("@/app/lib/capture/useCaptureAvailability", () => ({ useCaptureAvailability: () => "available" }));

import Sidebar from "@/components/sidebar";
import SettingsSidebar from "@/components/sidebar/SettingsSidebar";
import { sidebarCollapsedAtom } from "@/components/sidebar/sideBarAtoms";

function renderSidebar(collapsed: boolean) {
  const store = createStore();
  store.set(sidebarCollapsedAtom, collapsed);
  render(
    <Provider store={store}>
      <Sidebar />
    </Provider>,
  );
}

const iconOf = (name: string) => {
  const icon = screen.getByRole("link", { name }).querySelector("svg");
  if (!icon) throw new Error(`${name} has no icon`);
  return icon;
};

beforeEach(() => {
  nav.pathname = "/files";
});

describe.each([
  ["on the rail", true],
  ["expanded", false],
])("the main sidebar %s", (_, collapsed) => {
  it("fills Starred's star on its own page", () => {
    nav.pathname = "/starred";
    renderSidebar(collapsed);
    expect(iconOf("Starred")).toHaveAttribute("fill", "currentColor");
  });

  // A fill would hide the lines inside these.
  it.each([
    ["My Drive", "/files"],
    ["Captures", "/captures"],
  ])("keeps %s's icon an outline on its own page, and the star with it", (current, pathname) => {
    nav.pathname = pathname;
    renderSidebar(collapsed);
    expect(screen.getByRole("link", { name: current })).toHaveAttribute("aria-current", "page");
    expect(iconOf(current)).toHaveAttribute("fill", "none");
    expect(iconOf("Starred")).toHaveAttribute("fill", "none");
  });

  it("colours the current page's icon in the accent, not the paler link blue", () => {
    renderSidebar(collapsed);
    expect(iconOf("My Drive").parentElement).toHaveClass("text-drive-accent");
    expect(iconOf("My Drive").parentElement).not.toHaveClass("text-drive-accent-link");
    expect(iconOf("Starred").parentElement).toHaveClass("text-drive-icon");
  });
});

describe("the Settings sidebar", () => {
  it("colours the open section's icon as the main sidebar does", () => {
    render(
      <Provider store={createStore()}>
        <SettingsSidebar />
      </Provider>,
    );
    const icon = screen.getByRole("button", { name: /Synced folders/ }).querySelector("svg");
    expect(icon?.parentElement).toHaveClass("text-drive-accent");
  });
});
