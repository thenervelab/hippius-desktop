import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";

const openUrl = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(() => Promise.resolve({ url: "https://example.com/sign-in", provider: "google" })),
}));

import { OAuthButtonsGroup } from "../OAuthButtons";

const google = () => screen.getByRole("button", { name: "Continue with Google" });

beforeEach(() => {
  openUrl.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("a provider's sign-in page", () => {
  it("says so when it does not open, and takes the message back on the next try", async () => {
    openUrl.mockRejectedValueOnce(new Error("no browser"));
    render(<OAuthButtonsGroup onAccessKeyClick={vi.fn()} />);
    fireEvent.click(google());
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't open the Google sign-in page.");
    expect(google()).toBeEnabled();

    openUrl.mockResolvedValueOnce(undefined);
    fireEvent.click(google());
    await waitFor(() => expect(openUrl).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("can be asked for again when no browser ever came to the front", async () => {
    vi.useFakeTimers();
    try {
      openUrl.mockResolvedValue(undefined);
      render(<OAuthButtonsGroup onAccessKeyClick={vi.fn()} />);
      await act(async () => {
        fireEvent.click(google());
      });
      expect(google()).toBeDisabled();
      act(() => void vi.advanceTimersByTime(15_000));
      expect(google()).toBeEnabled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("offline", () => {
  it("waits for a connection instead of opening a provider page that cannot load", () => {
    const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    try {
      render(<OAuthButtonsGroup onAccessKeyClick={vi.fn()} />);
      expect(google()).toBeDisabled();
      expect(screen.getByRole("status")).toHaveTextContent("You're offline.");
      // The access key form says offline itself, after it is tried.
      expect(screen.getByRole("button", { name: "Continue with access key" })).toBeEnabled();

      onLine.mockReturnValue(true);
      act(() => void window.dispatchEvent(new Event("online")));
      expect(google()).toBeEnabled();
      expect(screen.queryByRole("status")).toBeNull();
    } finally {
      onLine.mockRestore();
    }
  });
});
