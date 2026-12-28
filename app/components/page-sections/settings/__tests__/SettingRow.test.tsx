import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

import ToggleSwitch from "@/components/ui/ToggleSwitch";
import { SettingRow, SettingRowsSkeleton } from "../SettingRow";

describe("a row with a switch", () => {
  it("flips once from a click anywhere on it, and once from the switch itself", () => {
    const onChange = vi.fn();
    render(
      <SettingRow
        title="Sounds"
        description="Plays when a sync ends."
        control={<ToggleSwitch ariaLabel="Sounds" checked={false} onChange={onChange} />}
      />,
    );
    fireEvent.click(screen.getByText("Plays when a sync ends."));
    expect(onChange).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("switch", { name: "Sounds" }));
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it.each([false, true])("does nothing while the switch is disabled (kept focusable: %s)", (soft) => {
    const onChange = vi.fn();
    render(
      <SettingRow
        title="Sounds"
        control={
          <ToggleSwitch
            ariaLabel="Sounds"
            checked={false}
            disabled
            focusableWhenDisabled={soft}
            onChange={onChange}
          />
        }
      />,
    );
    fireEvent.click(screen.getByText("Sounds"));
    expect(onChange).not.toHaveBeenCalled();
  });

  // What is under the words is there to read or press, not to flip the switch.
  it("leaves the rest of the row alone when it has something below", () => {
    const onChange = vi.fn();
    render(
      <SettingRow
        title="Sounds"
        below={<p>Not on your plan.</p>}
        control={<ToggleSwitch ariaLabel="Sounds" checked={false} onChange={onChange} />}
      />,
    );
    fireEvent.click(screen.getByText("Not on your plan."));
    expect(onChange).not.toHaveBeenCalled();
  });
});

// Rows with no line under the title (the emails) load as bones of their
// height, so the group does not shrink when they arrive.
describe("loading rows", () => {
  it("draws a title and a line per row by default", () => {
    const { container } = render(<SettingRowsSkeleton rows={2} label="Loading" />);
    expect(container.querySelectorAll(".animate-pulse")).toHaveLength(4);
  });

  it("draws the title alone, in a row-high box, for title-only rows", () => {
    const { container } = render(<SettingRowsSkeleton rows={4} titleOnly label="Loading email settings" />);
    expect(screen.getByRole("status", { name: "Loading email settings" })).toBeInTheDocument();
    expect(container.querySelectorAll(".animate-pulse")).toHaveLength(4);
    expect(container.querySelectorAll(".h-6")).toHaveLength(4);
  });
});
