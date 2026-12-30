import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom";

const tauri = await vi.hoisted(async () => {
  const { makeTauriMock } = await import("@/app/lib/test-utils/tauriMock");
  return makeTauriMock();
});
vi.mock("@tauri-apps/api/core", () => tauri.core);
vi.mock("@tauri-apps/api/event", () => tauri.event);
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import LinkExpirySetting from "../LinkExpirySetting";

/** The rest of what Rust keeps with it, which a change must not touch. */
const REST = { copyLink: true, microphoneDevice: "usb-mic" };
let stored: Record<string, unknown>;
let seq = 0;

beforeEach(() => {
  tauri.reset();
  tauri.onInvoke("capture_get_options", () => stored);
  // Rust merges a patch into what it stores and numbers each save.
  tauri.onInvoke("capture_set_options", (args) => {
    stored = { ...stored, ...(args as { options: Record<string, unknown> }).options };
    return { options: stored, countdownSecs: 3, cameraFilmed: true, seq: ++seq };
  });
});

const pressed = (name: string) =>
  within(screen.getByRole("group", { name: "Links expire after" })).getByRole("button", { name });

// One-click links never expire unless the user chose otherwise (Rust's
// default); every other lifetime stays a choice.
describe("how long one-click links last", () => {
  it("shows Rust's default as selected when nothing was chosen", async () => {
    stored = { ...REST, linkExpiry: null, defaultLinkExpiry: "never" };
    render(<LinkExpirySetting />);
    await screen.findByRole("group", { name: "Links expire after" });
    expect(pressed("Never")).toHaveAttribute("aria-pressed", "true");
    expect(pressed("30 days")).toHaveAttribute("aria-pressed", "false");
  });

  it("offers every lifetime", async () => {
    stored = { ...REST, linkExpiry: null, defaultLinkExpiry: "never" };
    render(<LinkExpirySetting />);
    await screen.findByRole("group", { name: "Links expire after" });
    for (const name of ["1 day", "7 days", "30 days", "Never"]) expect(pressed(name)).toBeInTheDocument();
  });

  it("shows a saved 30 days as chosen, and saves only the new choice", async () => {
    stored = { ...REST, linkExpiry: "30d", defaultLinkExpiry: "never" };
    render(<LinkExpirySetting />);
    await screen.findByRole("group", { name: "Links expire after" });
    expect(pressed("30 days")).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(pressed("7 days"));
    await waitFor(() =>
      expect(tauri.core.invoke).toHaveBeenCalledWith("capture_set_options", {
        options: { linkExpiry: "7d" },
      }),
    );
    await waitFor(() => expect(pressed("7 days")).toHaveAttribute("aria-pressed", "true"));
  });

  it("shows nothing for a backend that names no default", async () => {
    stored = { ...REST };
    const { container } = render(<LinkExpirySetting />);
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it("says when it could not be read, and reads it again", async () => {
    stored = { ...REST, linkExpiry: null, defaultLinkExpiry: "30d" };
    tauri.onInvoke("capture_get_options", () => {
      throw new Error("locked");
    });
    render(<LinkExpirySetting />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load how long links last.");
    tauri.onInvoke("capture_get_options", () => stored);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("group", { name: "Links expire after" })).toBeInTheDocument();
  });
});
