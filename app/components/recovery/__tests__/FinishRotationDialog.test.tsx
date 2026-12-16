import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { useState } from "react";

const resume = vi.hoisted(() => vi.fn());
vi.mock("@/app/lib/utils/recovery", () => ({
  resumeRecoveryPasswordRotation: resume,
  validateRecoveryPassword: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => Promise.resolve(null)) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import FinishRotationDialog from "../FinishRotationDialog";

function Host() {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        open again
      </button>
      <FinishRotationDialog open={open} onOpenChange={setOpen} />
    </>
  );
}

const field = () => screen.getByLabelText("New password");

// Braces on purpose: vitest runs a function returned here as a clean-up.
beforeEach(() => {
  resume.mockReset();
});

describe("Finish password change", () => {
  it("keeps nothing that was typed, and no refusal, after it is closed", async () => {
    resume.mockRejectedValue({ kind: "WrongUnlockPassword", message: "Wrong password. Try again." });
    render(<Host />);
    fireEvent.change(field(), { target: { value: "a typed password" } });
    fireEvent.click(screen.getByRole("button", { name: "Finish" }));
    expect(await screen.findByText("Wrong password. Try again.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "open again" }));
    expect(field()).toHaveValue("");
    expect(screen.queryByText("Wrong password. Try again.")).toBeNull();
  });

  it("stays up while the password is being checked", async () => {
    let answer: () => void = () => {};
    resume.mockReturnValue(new Promise<void>((resolve) => (answer = resolve)));
    render(<Host />);
    fireEvent.change(field(), { target: { value: "a typed password" } });
    fireEvent.click(screen.getByRole("button", { name: "Finish" }));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    answer();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
