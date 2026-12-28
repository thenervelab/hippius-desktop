import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";

const tauri = await vi.hoisted(async () => {
  const { makeTauriMock } = await import("@/app/lib/test-utils/tauriMock");
  return makeTauriMock();
});
vi.mock("@tauri-apps/api/core", () => tauri.core);
vi.mock("@tauri-apps/api/event", () => tauri.event);
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import DeviceNameSetting from "../DeviceNameSetting";

const field = () => screen.getByRole("textbox", { name: "Device name" });
const saves = () => tauri.core.invoke.mock.calls.filter(([c]) => c === "set_device_name").map(([, args]) => args);

async function edit() {
  render(<DeviceNameSetting />);
  fireEvent.click(await screen.findByRole("button", { name: "Edit device name" }));
}

beforeEach(() => {
  tauri.reset();
  toast.error.mockClear();
  toast.success.mockClear();
  tauri.onInvoke("get_device_name", () => "Studio");
  tauri.onInvoke("set_device_name", () => null);
});

describe("this computer's name", () => {
  it("saves the trimmed name and shows it", async () => {
    await edit();
    expect(field()).toHaveValue("Studio");
    fireEvent.change(field(), { target: { value: "  Desk Mac " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Desk Mac")).toBeInTheDocument();
    expect(saves()).toEqual([{ name: "Desk Mac" }]);
    // The field is gone, so the keyboard goes back to where editing began.
    expect(screen.getByRole("button", { name: "Edit device name" })).toHaveFocus();
  });

  it("saves on Enter, and drops the change on Escape", async () => {
    await edit();
    fireEvent.change(field(), { target: { value: "Other" } });
    fireEvent.keyDown(field(), { key: "Escape" });
    expect(screen.getByText("Studio")).toBeInTheDocument();
    expect(saves()).toEqual([]);

    fireEvent.click(screen.getByRole("button", { name: "Edit device name" }));
    fireEvent.change(field(), { target: { value: "Desk Mac" } });
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(await screen.findByText("Desk Mac")).toBeInTheDocument();
  });

  it("refuses a blank name", async () => {
    await edit();
    fireEvent.change(field(), { target: { value: "   " } });
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(toast.error).toHaveBeenCalledWith("Device name cannot be empty");
    expect(saves()).toEqual([]);
    expect(field()).toBeInTheDocument();
  });

  it("keeps the field and what was typed when the save fails", async () => {
    tauri.onInvoke("set_device_name", () => {
      throw new Error("locked");
    });
    await edit();
    fireEvent.change(field(), { target: { value: "Desk Mac" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Failed to save device name"));
    expect(field()).toHaveValue("Desk Mac");
  });

  it("says when the name could not be read, and reads it again", async () => {
    tauri.onInvoke("get_device_name", () => {
      throw new Error("locked");
    });
    render(<DeviceNameSetting />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load this computer's name.");
    tauri.onInvoke("get_device_name", () => "Studio");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Studio")).toBeInTheDocument();
  });
});
