// @vitest-environment jsdom
// "Signing you in" must not be a spinner forever: when the hand-off back
// from the browser never finishes, the card says so and offers the way back.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

const replace = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push: vi.fn() }),
  useSearchParams: () => new URLSearchParams("code=c&state=s"),
}));
// Rust never answers: the hand-off is stuck.
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => new Promise(() => {})) }));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: () => Promise.resolve("0.0.0") }));
vi.mock("@/app/lib/wallet-auth-context", () => ({ useWalletAuth: () => ({ setOAuthSession: vi.fn() }) }));

import OAuthCallbackPage from "../page";

beforeEach(() => {
  vi.useFakeTimers();
  replace.mockReset();
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("the sign-in hand-off page", () => {
  it("offers Back to sign in once the sign-in has taken 8 seconds", () => {
    render(<OAuthCallbackPage />);
    expect(screen.getByText("Signing you in")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Back to sign in" })).toBeNull();

    act(() => void vi.advanceTimersByTime(7_900));
    expect(screen.queryByText("Taking longer than usual.")).toBeNull();

    act(() => void vi.advanceTimersByTime(200));
    expect(screen.getByText("Taking longer than usual.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Back to sign in" }));
    expect(replace).toHaveBeenCalledWith("/login");
  });
});
