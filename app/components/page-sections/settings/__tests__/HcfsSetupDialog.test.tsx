import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
const protect = vi.hoisted(() => vi.fn());
vi.mock("@/app/lib/hooks/useMainWindowCaptureProtection", () => ({
  useMainWindowCaptureProtection: protect,
}));
// Rust scores the password; the test stands in for it with the same verdicts
// the unlock password dialogs get.
const score = vi.hoisted(() => vi.fn());
vi.mock("@/app/lib/utils/recovery", () => ({ validateRecoveryPassword: score }));

import { HcfsSetupDialog } from "../HcfsSetupDialog";

const verdict = (v: "too_short" | "weak" | "strong") => ({
  bits: v === "strong" ? 80 : 0,
  verdict: v,
  label: { too_short: "Too short", weak: "Weak", strong: "Strong" }[v],
  progressPercent: v === "strong" ? 100 : 10,
  hints: v === "strong" ? [] : ["Use at least 10 characters. A few unrelated words work well."],
  acceptableForSubmit: v === "strong",
});

beforeEach(() => {
  protect.mockReset();
  score.mockReset();
  score.mockImplementation(async (p: string) =>
    verdict(p.length < 10 ? "too_short" : p.includes(" ") ? "strong" : "weak"),
  );
});

const dialog = (open: boolean, onComplete = vi.fn()) => (
  <HcfsSetupDialog open={open} onClose={vi.fn()} onComplete={onComplete} />
);
const field = () => screen.getByPlaceholderText<HTMLInputElement>("Enter a strong password");
const confirm = () => screen.getByPlaceholderText<HTMLInputElement>("Confirm your password");
const setUp = () => screen.getByRole("button", { name: "Set up sync" });
const type = (value: string) => {
  fireEvent.change(field(), { target: { value } });
  fireEvent.change(confirm(), { target: { value } });
};

it("opens empty and hidden again after it was closed with a password in it", () => {
  const view = render(dialog(true));
  type("a long secret");
  fireEvent.click(screen.getAllByRole("button", { name: "Show password" })[0]);
  expect(field().type).toBe("text");
  expect(protect).toHaveBeenLastCalledWith(true);

  view.rerender(dialog(false));
  expect(screen.queryByRole("dialog")).toBeNull();
  view.rerender(dialog(true));
  expect(field().value).toBe("");
  expect(field().type).toBe("password");
  expect(confirm().value).toBe("");
  expect(protect).toHaveBeenLastCalledWith(false);
});

// The same rule as the unlock password: an 8-character password used to be
// enough here, and both end up as the one password that opens the files.
describe("the unlock password's rule", () => {
  it("keeps Set up sync off for a short or weak password and shows the meter", async () => {
    const onComplete = vi.fn();
    render(dialog(true, onComplete));

    type("abcdefgh");
    expect(await screen.findByText("Too short")).toBeTruthy();
    expect(screen.getByText(/at least 10 characters/)).toBeTruthy();
    expect(setUp()).toBeDisabled();

    type("abcdefghijkl");
    expect(await screen.findByText("Weak")).toBeTruthy();
    expect(setUp()).toBeDisabled();
    fireEvent.keyDown(confirm(), { key: "Enter" });
    fireEvent.click(setUp());
    expect(onComplete).not.toHaveBeenCalled();
  });

  it("sets up sync once the password is Strong and typed twice", async () => {
    const onComplete = vi.fn();
    render(dialog(true, onComplete));
    const strong = "correct horse battery staple";

    fireEvent.change(field(), { target: { value: strong } });
    fireEvent.change(confirm(), { target: { value: "correct horse" } });
    expect(await screen.findByText("Strong")).toBeTruthy();
    expect(screen.getByText("Passwords do not match.")).toBeTruthy();
    expect(setUp()).toBeDisabled();

    fireEvent.change(confirm(), { target: { value: strong } });
    await waitFor(() => expect(setUp()).not.toBeDisabled());
    fireEvent.click(setUp());
    expect(onComplete).toHaveBeenCalledWith(expect.objectContaining({ password: strong }));
  });
});
