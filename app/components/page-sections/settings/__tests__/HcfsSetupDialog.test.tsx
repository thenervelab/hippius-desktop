import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
const protect = vi.hoisted(() => vi.fn());
vi.mock("@/app/lib/hooks/useMainWindowCaptureProtection", () => ({
  useMainWindowCaptureProtection: protect,
}));

import { HcfsSetupDialog } from "../HcfsSetupDialog";

beforeEach(() => protect.mockReset());

const dialog = (open: boolean) => (
  <HcfsSetupDialog open={open} onClose={vi.fn()} onComplete={vi.fn()} />
);
const field = () => screen.getByPlaceholderText<HTMLInputElement>("Enter a strong password");

it("opens empty and hidden again after it was closed with a password in it", () => {
  const view = render(dialog(true));
  fireEvent.change(field(), { target: { value: "a long secret" } });
  fireEvent.change(screen.getByPlaceholderText("Confirm your password"), { target: { value: "a long secret" } });
  fireEvent.click(screen.getAllByRole("button", { name: "Show password" })[0]);
  expect(field().type).toBe("text");
  expect(protect).toHaveBeenLastCalledWith(true);

  view.rerender(dialog(false));
  expect(screen.queryByRole("dialog")).toBeNull();
  view.rerender(dialog(true));
  expect(field().value).toBe("");
  expect(field().type).toBe("password");
  expect(screen.getByPlaceholderText<HTMLInputElement>("Confirm your password").value).toBe("");
  expect(protect).toHaveBeenLastCalledWith(false);
});
