// Which layer a dialog is on decides what can cover it. `gate` is the one for
// sign-in and recovery, level with FramedDialog and ConfirmDialog.
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

import Dialog from "../Dialog";

describe("Dialog layers", () => {
  it("puts a gate's backdrop and card above an ordinary dialog's", () => {
    const { rerender } = render(<Dialog open onClose={vi.fn()} title="Unlock" layer="gate" />);
    const card = () => screen.getByRole("dialog");
    const gate = card().className;
    expect(gate).toContain("z-raised-above");
    rerender(<Dialog open onClose={vi.fn()} title="Unlock" />);
    expect(card()).toHaveClass("z-dialog");
  });

  it("draws no Close button in the centred header", () => {
    render(<Dialog open onClose={vi.fn()} title="Unlock" header="center" />);
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
  });
});
