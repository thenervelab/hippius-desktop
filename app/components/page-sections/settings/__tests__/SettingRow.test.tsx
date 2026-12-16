import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

import ToggleSwitch from "@/components/ui/ToggleSwitch";
import { SettingRow } from "../SettingRow";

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
