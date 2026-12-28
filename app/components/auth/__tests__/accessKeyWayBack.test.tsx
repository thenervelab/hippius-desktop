import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

const h = vi.hoisted(() => ({ signedIn: true, search: "reauth=1", replace: vi.fn(), login: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: h.replace, push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(h.search),
}));
vi.mock("@/app/lib/wallet-auth-context", () => ({
  useWalletAuth: () => ({ isAuthenticated: h.signedIn, login: h.login }),
}));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: () => Promise.resolve("1.0.0") }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => Promise.resolve(null)) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(() => Promise.resolve(() => {})) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));

import { LoginForm } from "../LoginForm";

const online = vi.spyOn(window.navigator, "onLine", "get");

beforeEach(() => {
  h.signedIn = true;
  h.search = "reauth=1";
  h.replace.mockClear();
  h.login.mockReset();
  online.mockReturnValue(true);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => online.mockReset());

async function signIn() {
  fireEvent.change(screen.getByLabelText("Access key"), { target: { value: "one two three" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  return screen.findByRole("alert");
}

describe("the access key form", () => {
  it("leads back into the app for someone who is still signed in", () => {
    render(<LoginForm />);
    expect(screen.queryByRole("button", { name: "Back to sign-in options" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Back to Hippius" }));
    expect(h.replace).toHaveBeenCalledWith("/");
  });

  it("leads back to the sign-in options otherwise", () => {
    h.signedIn = false;
    render(<LoginForm />);
    fireEvent.click(screen.getByRole("button", { name: "Back to sign-in options" }));
    expect(screen.getByRole("button", { name: "Continue with Google" })).toBeInTheDocument();
    expect(h.replace).not.toHaveBeenCalled();
  });

  it("does not blame the key while the computer is offline", async () => {
    h.login.mockRejectedValue({ kind: "Other", message: "Challenge request failed" });
    render(<LoginForm />);
    online.mockReturnValue(false);
    expect(await signIn()).toHaveTextContent("You're offline.");
    online.mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText(/^That access key didn't work/)).toBeInTheDocument();
  });
});
