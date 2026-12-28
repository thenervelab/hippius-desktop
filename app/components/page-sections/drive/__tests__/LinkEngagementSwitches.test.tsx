import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

import LinkEngagementSwitches, {
  FREE_OFF_NOTE,
  INSIGHTS_LOCKED_DESCRIPTION,
  LINK_SWITCHES,
  PAID,
  SWITCHES_NOTE,
  SWITCHES_NOTE_LOCKED,
  UPGRADE_NOTICE_LABEL,
} from "../LinkEngagementSwitches";
import { LOCKED_ACTION, LOCKED_PROMPT } from "@/components/page-sections/shares/insights/insightsView";

const ALL = { insights: true, comments: true, reactions: true };
const OFF = { insights: false, comments: false, reactions: false };

function setup(switchesInPlan: boolean | null, value = OFF, layout?: "stack" | "list") {
  const onChange = vi.fn();
  const onUpgrade = vi.fn();
  render(
    <LinkEngagementSwitches
      offered={ALL}
      value={value}
      switchesInPlan={switchesInPlan}
      onChange={onChange}
      onUpgrade={onUpgrade}
      layout={layout}
    />,
  );
  return { onChange, onUpgrade };
}

describe("turning a switch off on the free plan", () => {
  it("says before it is turned off that it can't come back without upgrading", () => {
    setup(false, { insights: false, comments: true, reactions: false });
    expect(screen.getByText(FREE_OFF_NOTE)).toBeInTheDocument();
  });

  it("says nothing when nothing is on", () => {
    setup(false, OFF);
    expect(screen.queryByText(FREE_OFF_NOTE)).toBeNull();
  });

  it("says nothing on a paid plan", () => {
    setup(true, ALL);
    expect(screen.queryByText(FREE_OFF_NOTE)).toBeNull();
  });

  it("says nothing on a plan that could not be read", () => {
    setup(null, ALL);
    expect(screen.queryByText(FREE_OFF_NOTE)).toBeNull();
  });
});

describe("LinkEngagementSwitches and the plan", () => {
  it("turns Insights on for a paid plan", () => {
    const { onChange } = setup(true);
    fireEvent.click(screen.getByRole("switch", { name: "Insights" }));
    expect(onChange).toHaveBeenCalledWith({ ...OFF, insights: true });
    expect(screen.queryByText(LOCKED_PROMPT)).toBeNull();
  });

  it("shows the upgrade prompt instead of turning Insights on for a free plan", () => {
    const { onChange, onUpgrade } = setup(false, OFF, "list");
    expect(screen.getByText(INSIGHTS_LOCKED_DESCRIPTION)).toBeInTheDocument();
    expect(screen.queryByText(LOCKED_PROMPT)).toBeNull();

    fireEvent.click(screen.getByRole("switch", { name: "Insights" }));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("switch", { name: "Insights" })).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText(LOCKED_PROMPT)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: LOCKED_ACTION }));
    expect(onUpgrade).toHaveBeenCalledTimes(1);
  });

  it.each(["Comments", "Reactions"])("shows the upgrade prompt instead of turning %s on for a free plan", (name) => {
    const { onChange } = setup(false);
    fireEvent.click(screen.getByRole("switch", { name }));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("switch", { name })).toHaveAttribute("aria-checked", "false");
    expect(screen.getByRole("region", { name: UPGRADE_NOTICE_LABEL })).toHaveTextContent(LOCKED_PROMPT);
  });

  it("says on every row of the Insights sheet's list that the switch is paid, on a free plan", () => {
    setup(false, OFF, "list");
    for (const s of LINK_SWITCHES) expect(screen.getByText(s.locked)).toBeInTheDocument();
  });

  it("marks every switch in the share dialog as paid on a free plan, with one line under them", () => {
    setup(false);
    expect(screen.getAllByText(PAID)).toHaveLength(LINK_SWITCHES.length);
    expect(screen.getByText(SWITCHES_NOTE_LOCKED)).toBeInTheDocument();
  });

  it("marks none on a paid plan", () => {
    setup(true);
    expect(screen.queryByText(PAID)).toBeNull();
    expect(screen.getByText(SWITCHES_NOTE)).toBeInTheDocument();
  });

  it("lets a free link that already has comments and reactions turn them off", () => {
    const on = { insights: false, comments: true, reactions: true };
    const { onChange } = setup(false, on);
    fireEvent.click(screen.getByRole("switch", { name: "Comments" }));
    expect(onChange).toHaveBeenCalledWith({ ...on, comments: false });
    fireEvent.click(screen.getByRole("switch", { name: "Reactions" }));
    expect(onChange).toHaveBeenCalledWith({ ...on, reactions: false });
    expect(screen.queryByText(LOCKED_PROMPT)).toBeNull();
  });

  it("turns comments and reactions on for a paid plan", () => {
    const { onChange } = setup(true);
    fireEvent.click(screen.getByRole("switch", { name: "Reactions" }));
    expect(onChange).toHaveBeenCalledWith({ ...OFF, reactions: true });
    expect(screen.queryByText(LOCKED_PROMPT)).toBeNull();
  });

  it("lets a free link that already has Insights turn them off", () => {
    const { onChange } = setup(false, ALL);
    fireEvent.click(screen.getByRole("switch", { name: "Insights" }));
    expect(onChange).toHaveBeenCalledWith({ ...ALL, insights: false });
    expect(screen.queryByText(LOCKED_PROMPT)).toBeNull();
  });

  it("locks nothing when the plan could not be read", () => {
    const { onChange } = setup(null);
    expect(screen.queryByText(INSIGHTS_LOCKED_DESCRIPTION)).toBeNull();
    fireEvent.click(screen.getByRole("switch", { name: "Insights" }));
    expect(onChange).toHaveBeenCalledWith({ ...OFF, insights: true });
    fireEvent.click(screen.getByRole("switch", { name: "Comments" }));
    expect(onChange).toHaveBeenCalledWith({ ...OFF, comments: true });
    expect(screen.queryByText(LOCKED_PROMPT)).toBeNull();
  });
});
