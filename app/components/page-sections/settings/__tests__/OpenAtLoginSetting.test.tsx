// The Settings switch for Open at login (General, This computer).
//
// It shows the system's own entry (Rust reads it every time), relays a click
// to Rust, hides where this copy cannot register itself, and on a Linux
// desktop with no tray says why the app opens with its window.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom";

import OpenAtLoginSetting, {
  OPEN_AT_LOGIN_LINE,
  OPEN_AT_LOGIN_NO_TRAY_LINE,
} from "../OpenAtLoginSetting";

const invokeMock = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));

const toastMock = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock }));

type Kind = "on" | "off" | "unsupported";
let kind: Kind;
let closeQuits: boolean;
let setFails: boolean;

describe("OpenAtLoginSetting", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    toastMock.error.mockReset();
    kind = "on";
    closeQuits = false;
    setFails = false;
    invokeMock.mockImplementation(async (command: string, args?: { enabled?: boolean }) => {
      switch (command) {
        case "open_at_login_state":
          return { kind, closeQuits };
        case "set_open_at_login":
          if (setFails) throw { kind: "Validation", message: "Couldn't change Open at login. Try again." };
          kind = args?.enabled ? "on" : "off";
          return { kind, closeQuits };
        default:
          throw new Error(`unexpected command ${command}`);
      }
    });
  });

  it("shows the switch on, with its one line", async () => {
    render(<OpenAtLoginSetting />);
    const toggle = await screen.findByRole("switch", { name: "Open at login" });
    expect(toggle).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText(OPEN_AT_LOGIN_LINE)).toBeInTheDocument();
  });

  it("reads off when the system's entry is gone", async () => {
    kind = "off";
    render(<OpenAtLoginSetting />);
    expect(await screen.findByRole("switch", { name: "Open at login" })).toHaveAttribute("aria-checked", "false");
  });

  it("turns it off and on through Rust", async () => {
    render(<OpenAtLoginSetting />);
    const toggle = await screen.findByRole("switch", { name: "Open at login" });
    fireEvent.click(toggle);
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("set_open_at_login", { enabled: false }));
    await waitFor(() => expect(toggle).toHaveAttribute("aria-checked", "false"));
    fireEvent.click(toggle);
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("set_open_at_login", { enabled: true }));
    await waitFor(() => expect(toggle).toHaveAttribute("aria-checked", "true"));
  });

  it("says Rust's words when the system refuses, and shows what is really set", async () => {
    setFails = true;
    render(<OpenAtLoginSetting />);
    const toggle = await screen.findByRole("switch", { name: "Open at login" });
    fireEvent.click(toggle);
    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith("Couldn't change Open at login. Try again."));
    expect(toggle).toHaveAttribute("aria-checked", "true");
  });

  it("explains the window on a desktop with no tray", async () => {
    closeQuits = true;
    render(<OpenAtLoginSetting />);
    expect(await screen.findByText(OPEN_AT_LOGIN_NO_TRAY_LINE)).toBeInTheDocument();
    expect(screen.queryByText(OPEN_AT_LOGIN_LINE)).not.toBeInTheDocument();
  });

  it("renders nothing for a copy that cannot register itself", async () => {
    kind = "unsupported";
    const { container } = render(<OpenAtLoginSetting />);
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("open_at_login_state"));
    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing when the backend has no such command", async () => {
    invokeMock.mockRejectedValue(new Error("command open_at_login_state not found"));
    const { container } = render(<OpenAtLoginSetting />);
    await waitFor(() => expect(invokeMock).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it("carries the id the settings search opens", async () => {
    const { container } = render(<OpenAtLoginSetting />);
    await screen.findByRole("switch", { name: "Open at login" });
    expect(container.querySelector('[data-setting-id="open-at-login"]')).not.toBeNull();
  });
});
