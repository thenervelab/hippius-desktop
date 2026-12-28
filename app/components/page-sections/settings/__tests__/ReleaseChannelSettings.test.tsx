import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";

const h = vi.hoisted(() => ({ current: "production" }));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: () => Promise.resolve("0.7.1") }));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {},
  invoke: vi.fn(() =>
    Promise.resolve({
      current: h.current,
      target: h.current === "staging" ? null : "beta",
      targetVersion: null,
      blockedReason: null,
      installInPlace: true,
      releasePageUrl: "",
      manualInstallHint: "",
    }),
  ),
}));

import ReleaseChannelSettings from "../ReleaseChannelSettings";
import { updateDialogOpenAtom, updateStore } from "@/app/components/updater/updateStore";

beforeEach(() => {
  h.current = "production";
  updateStore.set(updateDialogOpenAtom, false);
});

describe("Settings, Updates", () => {
  it("names the version and opens the update dialog, which does the check", async () => {
    render(<ReleaseChannelSettings />);
    expect(await screen.findByText("Version 0.7.1")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Check for updates" }));
    expect(updateStore.get(updateDialogOpenAtom)).toBe(true);
  });

  it("offers no check on an internal build, which has nothing to find", async () => {
    h.current = "staging";
    render(<ReleaseChannelSettings />);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Check for updates" })).toBeNull());
    expect(screen.getByText(/internal build/)).toBeInTheDocument();
  });
});
