import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";

const nav = vi.hoisted(() => ({ replace: vi.fn(), back: vi.fn(), section: "sync" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: nav.replace, back: nav.back, push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(`section=${nav.section}`),
}));
const flags = vi.hoisted(() => ({ capture: true }));
vi.mock("@/app/lib/featureFlags", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/featureFlags")>()),
  get SCREEN_CAPTURE_ENABLED() {
    return flags.capture;
  },
}));
vi.mock("../SidebarSearch", () => ({ default: () => <div data-testid="search" /> }));
// The account card has its own tests and its own IPC.
vi.mock("@/components/dashboard-title-wrapper/ProfileCard", () => ({ default: () => <div data-testid="account" /> }));

import SettingsSidebar from "../SettingsSidebar";
import { captureSupportedAtom } from "@/app/lib/capture/captureFlow";
import { rememberPageBeforeSettings } from "@/app/lib/settings/settingsReturn";

function renderSidebar(supported: boolean) {
  const store = createStore();
  store.set(captureSupportedAtom, supported);
  return render(
    <Provider store={store}>
      <SettingsSidebar />
    </Provider>,
  );
}

const entries = () =>
  screen
    .getAllByRole("button")
    .map((b) => b.textContent?.trim())
    .filter((t): t is string => !!t && t !== "Back");

beforeEach(() => {
  window.sessionStorage.clear();
  nav.replace.mockClear();
  nav.back.mockClear();
  nav.section = "sync";
  flags.capture = true;
});

// Search lives in the top bar, which stays up on Settings. Each mounted copy
// listens for Cmd+F, so a second one here opened two search palettes.
it("the settings sidebar mounts no search of its own", () => {
  renderSidebar(true);
  expect(screen.queryByTestId("search")).not.toBeInTheDocument();
});

describe("the settings sidebar's Screenshots & Recording tab", () => {
  it("sits right after Synced folders where capture works, and opens its section", () => {
    renderSidebar(true);
    const labels = entries();
    expect(labels.indexOf("Screenshots & Recording")).toBe(labels.indexOf("Synced folders") + 1);
    fireEvent.click(screen.getByRole("button", { name: "Screenshots & Recording" }));
    expect(nav.replace).toHaveBeenCalledWith("/settings?section=capture");
  });

  it("is absent where this computer cannot capture", () => {
    renderSidebar(false);
    expect(entries()).not.toContain("Screenshots & Recording");
    expect(entries()).toContain("Synced folders");
  });

  it("is absent where the lane has capture off", () => {
    flags.capture = false;
    renderSidebar(true);
    expect(entries()).not.toContain("Screenshots & Recording");
  });

  it("marks itself as the open section", () => {
    nav.section = "capture";
    renderSidebar(true);
    expect(screen.getByRole("button", { name: "Screenshots & Recording" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("button", { name: "General" })).not.toHaveAttribute("aria-current");
  });
});

describe("the settings sidebar's list", () => {
  // The account and the version are the slot's, at the foot of the column
  // under both sidebars, so they do not move when Settings opens.
  it("starts with Back, then the sections, and leaves the account to the slot", () => {
    renderSidebar(true);
    const back = screen.getByRole("button", { name: "Back" });
    const nav = screen.getByRole("navigation", { name: "Settings" });
    expect(back.compareDocumentPosition(nav)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.queryByTestId("account")).toBeNull();
  });

  // Billing is Storage & Plan in the main sidebar. The entries run in
  // labelled groups with no lines between them.
  it("offers no Billing entry, and draws no dividers", () => {
    const { container } = renderSidebar(true);
    expect(entries()).not.toContain("Billing");
    expect(container.querySelectorAll(".h-px")).toHaveLength(0);
  });
});

// The entry marked has to be the section on the page, whatever the address
// calls it.
describe("the open section", () => {
  it.each([
    ["", "General"],
    ["nope", "General"],
    ["appearance", "General"],
    ["customize-rpc", "Network"],
    ["sync", "Synced folders"],
  ])("marks %j as %s", (section, label) => {
    nav.section = section;
    renderSidebar(true);
    const current = screen.getAllByRole("button").filter((b) => b.getAttribute("aria-current") === "page");
    expect(current.map((b) => b.textContent)).toEqual([label]);
  });
});

describe("Back", () => {
  it("opens the page that was up before Settings, not the last step in the history", () => {
    rememberPageBeforeSettings("/trash");
    renderSidebar(true);
    fireEvent.click(screen.getByRole("button", { name: "Security" }));
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(nav.replace).toHaveBeenLastCalledWith("/trash");
    expect(nav.back).not.toHaveBeenCalled();
  });

  it("opens the Overview when Settings was opened first", () => {
    renderSidebar(true);
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(nav.replace).toHaveBeenCalledWith("/");
  });
});
