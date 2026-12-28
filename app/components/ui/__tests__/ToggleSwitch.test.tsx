import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

import ToggleSwitch from "../ToggleSwitch";

const track = () => screen.getByRole("switch").firstElementChild as HTMLElement;
const knob = () => track().firstElementChild as HTMLElement;

describe("ToggleSwitch", () => {
  it("reads as a switch: a wide track, filled with the accent and a white knob when on", () => {
    render(<ToggleSwitch ariaLabel="Skip Trash" checked onChange={vi.fn()} />);
    expect(screen.getByRole("switch", { name: "Skip Trash" })).toHaveAttribute("aria-checked", "true");
    expect(track().className).toMatch(/w-\[34px\]/);
    expect(track().className).toContain("bg-drive-accent");
    expect(knob().className).toContain("bg-white");
    expect(knob().className).toContain("translate-x-[15.6px]");
  });

  it("is a grey outline with a grey knob at the start when off", () => {
    render(<ToggleSwitch ariaLabel="Skip Trash" checked={false} onChange={vi.fn()} />);
    expect(track().className).toContain("border-drive-text-subtle");
    expect(track().className).not.toContain("bg-drive-accent");
    expect(knob().className).toContain("translate-x-0");
  });

  it("flips on a click, and not while it is saving", () => {
    const onChange = vi.fn();
    const { rerender } = render(<ToggleSwitch ariaLabel="Sounds" checked={false} onChange={onChange} />);
    fireEvent.click(screen.getByRole("switch"));
    expect(onChange).toHaveBeenCalledWith(true);
    rerender(<ToggleSwitch ariaLabel="Sounds" checked={false} onChange={onChange} disabled focusableWhenDisabled />);
    fireEvent.click(screen.getByRole("switch"));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("switch")).toHaveAttribute("aria-disabled", "true");
  });
});
