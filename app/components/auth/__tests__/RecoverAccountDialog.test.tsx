import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { useState } from "react";

const h = vi.hoisted(() => ({
  answers: {} as Record<string, (args: unknown) => unknown>,
  calls: [] as string[],
  picked: "/Users/sam/Restored" as string | null,
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn((cmd: string, args: unknown) => {
    h.calls.push(cmd);
    return Promise.resolve().then(() => h.answers[cmd]?.(args) ?? null);
  }),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(() => Promise.resolve(() => {})) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(() => Promise.resolve(h.picked)) }));

import { RecoverAccountDialog } from "../RecoverAccountDialog";

function Host() {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        open again
      </button>
      <RecoverAccountDialog open={open} onClose={() => setOpen(false)} />
    </>
  );
}

const words = () => screen.getByPlaceholderText("Enter or paste your 12 words");
const ACCOUNT = { ownerAddress: "5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty", scope: "read" };

/** Opens the dialog and starts a run, which ends when the returned call is made. */
async function startRun() {
  let finish: (summary: object) => void = () => {};
  h.answers.recover_account_files = () => new Promise((resolve) => (finish = resolve));
  render(<Host />);
  fireEvent.change(words(), { target: { value: "one two three" } });
  fireEvent.click(screen.getByRole("button", { name: "Find my accounts" }));
  fireEvent.click(await screen.findByRole("button", { name: "Choose folder" }));
  await screen.findByText("/Users/sam/Restored");
  fireEvent.click(screen.getByRole("button", { name: "Recover files" }));
  await screen.findByText("Recovering your files…");
  await waitFor(() => expect(h.calls).toContain("recover_account_files"));
  return (over: object) =>
    act(async () => finish({ folders: 2, filesRecovered: 1, filesFailed: 0, bytes: 1, errors: [], cancelled: false, ...over }));
}

beforeEach(() => {
  h.calls.length = 0;
  h.answers = { list_recoverable_accounts: () => [ACCOUNT] };
});

describe("Recover an account", () => {
  it("stays up while files are being recovered, and says what came back", async () => {
    const finish = await startRun();
    const dialog = screen.getByRole("dialog");
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
    fireEvent.keyDown(dialog, { key: "Escape" });
    fireEvent.click(dialog);
    expect(screen.getByText("Recovering your files…")).toBeInTheDocument();

    await finish({});
    expect(screen.getByText("Recovery complete")).toBeInTheDocument();
    expect(screen.getByText("1 file recovered from 2 folders")).toBeInTheDocument();
  });

  it("stops on Stop, once, and says it did not finish", async () => {
    const finish = await startRun();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(await screen.findByText("Stopping after the current file…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stop" })).toBeDisabled();
    expect(h.calls.filter((c) => c === "cancel_account_recovery")).toHaveLength(1);
    await finish({ cancelled: true });
    expect(screen.getByText("Recovery stopped before it finished")).toBeInTheDocument();
  });

  it("starts empty when it was closed while looking for accounts", async () => {
    let found: (accounts: object[]) => void = () => {};
    h.answers.list_recoverable_accounts = () => new Promise((resolve) => (found = resolve));
    render(<Host />);
    fireEvent.change(words(), { target: { value: "one two three" } });
    fireEvent.click(screen.getByRole("button", { name: "Find my accounts" }));
    await waitFor(() => expect(h.calls).toContain("list_recoverable_accounts"));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await act(async () => found([ACCOUNT]));
    fireEvent.click(screen.getByRole("button", { name: "open again" }));
    expect(words()).toHaveValue("");
  });

  it("says what to try when the words match no account", async () => {
    h.answers.list_recoverable_accounts = () => [];
    render(<Host />);
    fireEvent.change(words(), { target: { value: "one two three" } });
    fireEvent.click(screen.getByRole("button", { name: "Find my accounts" }));
    expect(await screen.findByText(/choose Continue with access key/)).toBeInTheDocument();
  });
});
