// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

import OnboardingLeftPanel from "../OnboardingLeftPanel";
import { ONBOARDING_SCREENS } from "../onboardingData";
import type { OnboardingAccountFacts } from "../useOnboardingFacts";
import type { FirstFolderStep } from "../useFirstFolderStep";

const byBadge = (text: string) =>
  ONBOARDING_SCREENS.find((s) => s.badges.some((b) => b.text === text))!;

const FACTS: OnboardingAccountFacts = {
  captureSupported: true,
  captureKeys: [],
  storageSource: "free",
  isAccessKeyAccount: false,
};

function renderPanel(badge: string, facts: Partial<OnboardingAccountFacts> = {}) {
  return render(
    <OnboardingLeftPanel
      screen={byBadge(badge)}
      facts={{ ...FACTS, ...facts }}
      currentPanelIndex={0}
      totalScreens={5}
      isFirstPanel={false}
      handlePrevious={() => {}}
      handleNext={() => {}}
    />,
  );
}

describe("OnboardingLeftPanel", () => {
  afterEach(cleanup);

  // Google, Apple and GitHub accounts have no seed to keep: telling them to
  // back one up sends them looking for something that does not exist.
  it("shows the recovery seed note to an access-key account only", () => {
    renderPanel("Security", { isAccessKeyAccount: true });
    expect(screen.getByRole("note").textContent).toMatch(/recovery seed/);
    cleanup();

    renderPanel("Security", { isAccessKeyAccount: false });
    expect(screen.queryByRole("note")).toBeNull();
  });

  // An access-key account has no unlock password yet, so the screen tells it
  // where to set one instead of describing a password it does not have.
  it("tells an access-key account where to set its unlock password", () => {
    renderPanel("Security", { isAccessKeyAccount: true });
    expect(screen.getByText(/Set one in Settings, under Security/)).toBeInTheDocument();
    expect(screen.queryByText(/Your unlock password works/)).toBeNull();
    cleanup();

    renderPanel("Security", { isAccessKeyAccount: false });
    expect(screen.getByText(/Your unlock password works/)).toBeInTheDocument();
  });

  it("says which step this is, and moves with Continue and Back", () => {
    const next = vi.fn();
    const back = vi.fn();
    const panel = (index: number) => (
      <OnboardingLeftPanel
        screen={byBadge("Capture")}
        facts={FACTS}
        currentPanelIndex={index}
        totalScreens={5}
        isFirstPanel={index === 0}
        handlePrevious={back}
        handleNext={next}
      />
    );
    const { rerender } = render(panel(1));
    expect(screen.getByText("Step 2 of 5")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(back).toHaveBeenCalledTimes(1);

    // The first step has nothing before it: no Back, and Skip lives top right.
    rerender(panel(0));
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Skip" })).toBeNull();
    expect(next).not.toHaveBeenCalled();
  });

  it("never shows the seed note on another screen", () => {
    renderPanel("Capture", { isAccessKeyAccount: true });
    expect(screen.queryByRole("note")).toBeNull();
  });

  // The keys are whatever the user saved, not the default.
  it("draws the saved shortcut on the capture screen", () => {
    renderPanel("Capture", { captureKeys: ["⌃", "⌥", "S"] });
    const row = screen.getByTestId("onboarding-shortcut");
    expect(within(row).getByLabelText("Shortcut ⌃ ⌥ S")).toBeTruthy();
  });

  // No keys (shortcut off, or the desktop binds it): no empty keycap row.
  it("draws no shortcut row without keys", () => {
    renderPanel("Capture", { captureKeys: [] });
    expect(screen.queryByTestId("onboarding-shortcut")).toBeNull();
  });

  it("lays the pills out as one row of equal cells", () => {
    renderPanel("Sharing");
    const list = screen.getByRole("list");
    expect(list.className).toContain("grid-cols-4");
    expect(within(list).getAllByRole("listitem")).toHaveLength(4);
  });

  it("drops the free storage cell for an account without a free tier", () => {
    renderPanel("Get started", { storageSource: "none" });
    const list = screen.getByRole("list");
    expect(list.className).toContain("grid-cols-2");
    expect(list.textContent).not.toMatch(/free/i);
  });

  it("holds the free storage cell while the overview loads", () => {
    renderPanel("Get started", { storageSource: undefined });
    const list = screen.getByRole("list");
    expect(list.className).toContain("grid-cols-3");
    expect(list.textContent).not.toMatch(/free/i);
  });

  // The first drive's folder sits on the Sync step and nowhere else.
  it("draws the first folder on the Sync step only", () => {
    const step: FirstFolderStep = {
      offer: { path: "/home/alex/Hippius Drive", display: "~/Hippius Drive", name: "Hippius Drive" },
      declined: false,
      error: null,
      change: async () => {},
      notNow: () => {},
      useIt: () => {},
      commit: async () => true,
    };
    const panel = (badge: string) => (
      <OnboardingLeftPanel
        screen={byBadge(badge)}
        facts={FACTS}
        currentPanelIndex={1}
        totalScreens={5}
        isFirstPanel={false}
        handlePrevious={() => {}}
        handleNext={() => {}}
        firstFolder={step}
      />
    );
    const { rerender } = render(panel("Sync"));
    expect(screen.getByTestId("first-folder").textContent).toContain("~/Hippius Drive");
    rerender(panel("Capture"));
    expect(screen.queryByTestId("first-folder")).toBeNull();
  });
});
