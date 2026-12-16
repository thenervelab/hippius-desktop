// The token is masked until asked for, one row at a time, and copied whole
// whether or not it is shown.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom";

const session = vi.hoisted(() => ({ value: null as { token: string } | null }));
vi.mock("@/lib/wallet-auth-context", () => ({ useWalletAuth: () => ({ oauthSession: session.value }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import ApiTokenSection from "../ApiTokenSection";

const TOKEN = "abcdefgh0123456789SECRETstuvwxyz";
const writeText = vi.fn().mockResolvedValue(undefined);

beforeEach(() => {
  writeText.mockClear();
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  session.value = { token: TOKEN };
});

const row = (name: string) => screen.getByRole("group", { name });

describe("the API token", () => {
  it("is masked until Show, in the row that was asked only", () => {
    const { container } = render(<ApiTokenSection />);
    expect(container).not.toHaveTextContent("SECRET");

    fireEvent.click(within(row("API token")).getByRole("button", { name: "Show token" }));
    expect(row("API token")).toHaveTextContent(TOKEN);
    expect(row("Authorization header")).not.toHaveTextContent("SECRET");

    fireEvent.click(within(row("API token")).getByRole("button", { name: "Hide token" }));
    expect(container).not.toHaveTextContent("SECRET");
  });

  it("copies the whole token, and the whole header", async () => {
    render(<ApiTokenSection />);
    await act(async () => {
      fireEvent.click(within(row("API token")).getByRole("button", { name: "Copy to clipboard" }));
    });
    expect(writeText).toHaveBeenLastCalledWith(TOKEN);
    await act(async () => {
      fireEvent.click(within(row("Authorization header")).getByRole("button", { name: "Copy to clipboard" }));
    });
    expect(writeText).toHaveBeenLastCalledWith(`Authorization: Token ${TOKEN}`);
  });

  it("draws no row without a session", () => {
    session.value = null;
    render(<ApiTokenSection />);
    expect(screen.getByText(/Please log in to view your API token/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
