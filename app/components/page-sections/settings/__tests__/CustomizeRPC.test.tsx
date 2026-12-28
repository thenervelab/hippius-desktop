// A new RPC endpoint is tested, then confirmed, then saved, and only then
// does the app restart.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

const tauri = await vi.hoisted(async () => {
  const { makeTauriMock } = await import("@/app/lib/test-utils/tauriMock");
  return makeTauriMock();
});
vi.mock("@tauri-apps/api/core", () => tauri.core);
vi.mock("@tauri-apps/api/event", () => tauri.event);
const relaunch = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { readFileSync } from "node:fs";
import { join } from "node:path";
import CustomizeRPC, { DEFAULT_RPC_ENDPOINT } from "../CustomizeRPC";

const NOW = "wss://rpc.hippius.network";
const NEW = "wss://node.example.com";
const calls = (command: string) => tauri.core.invoke.mock.calls.filter(([c]) => c === command).map(([, args]) => args);

async function typeNew() {
  render(<CustomizeRPC />);
  fireEvent.click(await screen.findByRole("button", { name: "Edit RPC endpoint" }));
  const field = await screen.findByRole("textbox", { name: "RPC endpoint" });
  expect(field).toHaveValue(NOW);
  fireEvent.change(field, { target: { value: NEW } });
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
}

beforeEach(() => {
  tauri.reset();
  relaunch.mockClear();
  tauri.onInvoke("get_wss_endpoint", () => NOW);
  tauri.onInvoke("test_rpc_endpoint_command", () => null);
  tauri.onInvoke("update_wss_endpoint_command", () => null);
});
afterEach(() => vi.useRealTimers());

describe("the RPC endpoint", () => {
  it("is tested and confirmed before it is saved, then the app restarts", async () => {
    await typeNew();
    expect(await screen.findByText("Confirm RPC endpoint")).toBeInTheDocument();
    expect(calls("test_rpc_endpoint_command")).toEqual([{ endpoint: NEW }]);
    expect(calls("update_wss_endpoint_command")).toEqual([]);

    vi.useFakeTimers();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Update & Restart" }));
    });
    expect(calls("update_wss_endpoint_command")).toEqual([{ endpoint: NEW }]);
    expect(relaunch).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(2000));
    expect(relaunch).toHaveBeenCalledTimes(1);
  });

  it("is not saved when the confirmation is cancelled", async () => {
    await typeNew();
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(Array.from(dialog.querySelectorAll("button")).find((b) => b.textContent === "Cancel")!);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(calls("update_wss_endpoint_command")).toEqual([]);
    // What was typed is still there to correct.
    expect(screen.getByRole("textbox", { name: "RPC endpoint" })).toHaveValue(NEW);
  });

  it("says what is wrong with one that does not answer, and asks for nothing", async () => {
    tauri.onInvoke("test_rpc_endpoint_command", () => {
      throw { kind: "Other", message: "connection refused (os error 61)" };
    });
    await typeNew();
    expect(await screen.findByText(/Connection refused\. The server might be down/)).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("offers Try again when the current one could not be read", async () => {
    tauri.onInvoke("get_wss_endpoint", () => {
      throw new Error("locked");
    });
    render(<CustomizeRPC />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load your RPC endpoint.");
    tauri.onInvoke("get_wss_endpoint", () => NOW);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(NOW)).toBeInTheDocument();
  });
});

describe("Reset to the default endpoint", () => {
  it("is offered only when another endpoint is in use, and is tested and confirmed like any other", async () => {
    tauri.onInvoke("get_wss_endpoint", () => NEW);
    render(<CustomizeRPC />);
    fireEvent.click(await screen.findByRole("button", { name: "Reset RPC endpoint to the default" }));
    expect(await screen.findByText("Confirm RPC endpoint")).toBeInTheDocument();
    expect(calls("test_rpc_endpoint_command")).toEqual([{ endpoint: DEFAULT_RPC_ENDPOINT }]);
    expect(calls("update_wss_endpoint_command")).toEqual([]);
  });

  it("is not offered on the default", async () => {
    render(<CustomizeRPC />);
    await screen.findByRole("button", { name: "Edit RPC endpoint" });
    expect(screen.queryByRole("button", { name: "Reset RPC endpoint to the default" })).toBeNull();
  });

  it("is the address Rust ships with", () => {
    const rust = readFileSync(join(process.cwd(), "src-tauri/src/blockchain/client.rs"), "utf8");
    expect(rust).toContain(`pub const WSS_ENDPOINT: &str = "${DEFAULT_RPC_ENDPOINT}";`);
  });
});
