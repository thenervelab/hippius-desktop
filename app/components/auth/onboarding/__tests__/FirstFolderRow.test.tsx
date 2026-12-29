import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";

// The tour's Sync step offers a new account its first drive. Rust decides
// who is offered it and where it goes (its own tests); this pins what the
// step shows and which answer it hands back to Rust as the step is left.

const ipc = vi.hoisted(() => ({
  offer: vi.fn(),
  location: vi.fn(),
  choose: vi.fn(),
}));
vi.mock("@/app/lib/tauri/firstFolder", () => ({
  getFirstFolderOffer: ipc.offer,
  getFirstFolderLocation: ipc.location,
  chooseFirstFolder: ipc.choose,
}));
const picker = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: picker.open }));
vi.mock("@tauri-apps/api/path", () => ({ homeDir: async () => "/Users/alex" }));

import FirstFolderRow from "../FirstFolderRow";
import { useFirstFolderStep, type FirstFolderStep } from "../useFirstFolderStep";

const HOME_OFFER = { path: "/Users/alex/Hippius Drive", display: "~/Hippius Drive", name: "Hippius Drive" };

let step: FirstFolderStep;
function Harness() {
  step = useFirstFolderStep();
  return <FirstFolderRow step={step} />;
}

async function renderStep() {
  render(<Harness />);
  await act(async () => {});
}

const refusal = (message: string) => ({ kind: "Validation", message });

describe("the first folder on the tour's Sync step", () => {
  beforeEach(() => {
    ipc.offer.mockResolvedValue(HOME_OFFER);
    ipc.location.mockReset();
    ipc.choose.mockReset().mockResolvedValue(undefined);
    picker.open.mockReset();
  });
  afterEach(cleanup);

  // An account with a drive already is offered nothing, and the step reads
  // as it always has.
  it("draws nothing when Rust offers no folder", async () => {
    ipc.offer.mockResolvedValue(null);
    await renderStep();
    expect(screen.queryByTestId("first-folder")).toBeNull();
    expect(await step.commit()).toBe(true);
    expect(ipc.choose).not.toHaveBeenCalled();
  });

  it("shows the folder filled in, and keeps it as the step is left", async () => {
    await renderStep();
    expect(screen.getByText("Hippius Drive")).toBeInTheDocument();
    expect(screen.getByText("~/Hippius Drive")).toBeInTheDocument();
    let ok = false;
    await act(async () => {
      ok = await step.commit();
    });
    expect(ok).toBe(true);
    expect(ipc.choose).toHaveBeenCalledWith("/Users/alex/Hippius Drive");
  });

  // Not now leaves the account with no drive (the empty Overview offers
  // Sync a folder), and forgets an answer given on an earlier pass.
  it("keeps no folder after Not now, until Use it", async () => {
    await renderStep();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(screen.getByText("No folder for now")).toBeInTheDocument();
    await act(async () => {
      await step.commit();
    });
    expect(ipc.choose).toHaveBeenLastCalledWith(null);

    fireEvent.click(screen.getByRole("button", { name: "Use it" }));
    expect(screen.getByText("~/Hippius Drive")).toBeInTheDocument();
    await act(async () => {
      await step.commit();
    });
    expect(ipc.choose).toHaveBeenLastCalledWith("/Users/alex/Hippius Drive");
  });

  it("moves the folder where Change puts it, as Rust places it", async () => {
    picker.open.mockResolvedValue("/Volumes/Work");
    ipc.location.mockResolvedValue({
      path: "/Volumes/Work/Hippius Drive",
      display: "/Volumes/Work/Hippius Drive",
      name: "Hippius Drive",
    });
    await renderStep();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Change where Hippius Drive goes" }));
    });
    expect(picker.open).toHaveBeenCalledWith(expect.objectContaining({ directory: true, defaultPath: "/Users/alex" }));
    expect(ipc.location).toHaveBeenCalledWith("/Volumes/Work");
    expect(screen.getByText("/Volumes/Work/Hippius Drive")).toBeInTheDocument();
    await act(async () => {
      await step.commit();
    });
    expect(ipc.choose).toHaveBeenCalledWith("/Volumes/Work/Hippius Drive");
  });

  it("says why Rust refused a folder picked with Change, and keeps the one it had", async () => {
    picker.open.mockResolvedValue("/Users/alex/.hippius");
    ipc.location.mockRejectedValue(
      refusal("That folder is where Hippius keeps its own files. Choose another place."),
    );
    await renderStep();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Change where Hippius Drive goes" }));
    });
    expect(screen.getByRole("alert")).toHaveTextContent("where Hippius keeps its own files");
    expect(screen.getByText("~/Hippius Drive")).toBeInTheDocument();
  });

  it("changes nothing when the picker is dismissed", async () => {
    picker.open.mockResolvedValue(null);
    await renderStep();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Change where Hippius Drive goes" }));
    });
    expect(ipc.location).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  // A folder that became unusable meanwhile (a file now has its name) keeps
  // the step on screen with the reason instead of moving on.
  it("stays on the step when Rust refuses the answer", async () => {
    ipc.choose.mockRejectedValue(refusal("That is a file, not a folder. Choose a folder."));
    await renderStep();
    let ok = true;
    await act(async () => {
      ok = await step.commit();
    });
    expect(ok).toBe(false);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("That is a file"));
  });

  it("moves on when the answer is lost for a reason that is not the folder's", async () => {
    ipc.choose.mockRejectedValue({ kind: "Auth", message: "No active account set" });
    await renderStep();
    let ok = false;
    await act(async () => {
      ok = await step.commit();
    });
    expect(ok).toBe(true);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
