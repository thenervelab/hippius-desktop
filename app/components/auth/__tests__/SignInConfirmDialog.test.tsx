import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";

import SignInConfirmDialog from "../SignInConfirmDialog";

// The question a sign-in asks before it replaces the account on this
// computer: one title line, Cancel and Sign in, nothing else.
describe("SignInConfirmDialog", () => {
  it("asks by the account's name, with Cancel and Sign in", () => {
    render(
      <SignInConfirmDialog account="ann@example.com" onSignIn={async () => undefined} onCancel={() => undefined} />,
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("Sign in as ann@example.com?")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
  });

  it("Sign in signs in and does not also cancel", async () => {
    const onSignIn = vi.fn(async () => undefined);
    const onCancel = vi.fn();
    render(<SignInConfirmDialog account="ann" onSignIn={onSignIn} onCancel={onCancel} />);

    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() => expect(onSignIn).toHaveBeenCalledTimes(1));
    // ConfirmDialog closes itself after confirming, through the same
    // callback Cancel uses; that close must not discard the sign-in.
    await waitFor(() => expect(onCancel).not.toHaveBeenCalled());
  });

  it("Cancel cancels and does not sign in", () => {
    const onSignIn = vi.fn(async () => undefined);
    const onCancel = vi.fn();
    render(<SignInConfirmDialog account="ann" onSignIn={onSignIn} onCancel={onCancel} />);

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onSignIn).not.toHaveBeenCalled();
  });

  it("Escape cancels", () => {
    const onCancel = vi.fn();
    render(<SignInConfirmDialog account="ann" onSignIn={async () => undefined} onCancel={onCancel} />);

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });

    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
