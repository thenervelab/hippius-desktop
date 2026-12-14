// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";

import OnboardingLeftPanel from "../OnboardingLeftPanel";
import { ONBOARDING_SCREENS } from "../onboardingData";
import type { OnboardingAccountFacts } from "../useOnboardingFacts";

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
      handleOnBoardingDone={() => {}}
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
});
