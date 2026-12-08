import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { toast } from "sonner";

import NdaSettings, { NDA_LABEL } from "../NdaSettings";
import { CHOOSE_NDA_LABEL, MANAGE_LABEL, SAVE_TO_LIST_LABEL } from "../SavedNdas";
import type { LinkNda } from "@/app/lib/tauri/shareNda";
import type { SavedNda, SavedNdas } from "@/app/lib/tauri/savedNdas";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const OFF: LinkNda = { offered: true, on: false, text: null, editable: true, inPlan: true };
const BOARD: SavedNda = { id: "a1", title: "Board NDA", text: "Board terms.\n{date}", updatedAt: "2026-12-02T00:00:00.000Z" };
const MUTUAL: SavedNda = { id: "b2", title: "Mutual NDA", text: "Mutual terms.", updatedAt: "2026-12-01T00:00:00.000Z" };
const LIST: SavedNdas = { offered: true, open: true, ndas: [BOARD, MUTUAL] };

/** Answers each command from `replies`, recording what was sent; anything else is refused. */
function answer(replies: Record<string, (args: Record<string, unknown>) => unknown>) {
  invokeMock.mockImplementation((cmd: string, args: Record<string, unknown>) => {
    const reply = replies[cmd];
    if (!reply) return Promise.reject(new Error(`unexpected ${cmd}`));
    try {
      return Promise.resolve(reply(args));
    } catch (err) {
      return Promise.reject(err);
    }
  });
}

/** Renders the setting and turns it on, so the text box is open. */
async function openBox() {
  render(<NdaSettings shareToken="tok" onUpgrade={vi.fn()} layout="list" />);
  fireEvent.click(await screen.findByRole("switch", { name: NDA_LABEL }));
  return screen.findByRole("textbox", { name: "NDA text" });
}

async function openPicker() {
  fireEvent.keyDown(await screen.findByRole("button", { name: CHOOSE_NDA_LABEL }), { key: "Enter" });
}

describe("saved NDAs in the NDA editor", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    vi.mocked(toast.error).mockClear();
    vi.mocked(toast.success).mockClear();
  });

  it("fills the box from a saved NDA, and the link stores that text", async () => {
    answer({
      share_get_nda: () => OFF,
      saved_ndas_list: () => LIST,
      share_set_nda: (a) => ({ ...OFF, on: true, text: String(a.text).trim() }),
    });
    const box = await openBox();
    await openPicker();
    expect(await screen.findByRole("menuitem", { name: "Mutual NDA" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitem", { name: "Board NDA" }));
    expect(box).toHaveValue("Board terms.\n{date}");

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("share_set_nda", { shareToken: "tok", text: "Board terms.\n{date}" }),
    );
  });

  it("saves the box to the list: a new text as a new entry, a chosen one over its entry", async () => {
    const saved: SavedNda = { id: "n3", title: "New text", text: "New text", updatedAt: "2026-12-08T00:00:00.000Z" };
    answer({
      share_get_nda: () => OFF,
      saved_ndas_list: () => LIST,
      saved_ndas_save: (a) => ({
        saved: a.id ? { ...BOARD, text: String(a.text) } : saved,
        list: { ...LIST, ndas: a.id ? LIST.ndas : [saved, ...LIST.ndas] },
      }),
    });
    const box = await openBox();
    // Nothing to save while the box is empty.
    await screen.findByRole("button", { name: CHOOSE_NDA_LABEL });
    expect(screen.queryByRole("button", { name: SAVE_TO_LIST_LABEL })).toBeNull();

    fireEvent.change(box, { target: { value: "New text" } });
    fireEvent.click(screen.getByRole("button", { name: SAVE_TO_LIST_LABEL }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("saved_ndas_save", { id: null, title: null, text: "New text" }),
    );
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Saved to your NDAs"));

    await openPicker();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Board NDA" }));
    fireEvent.change(box, { target: { value: "Board terms, edited." } });
    fireEvent.click(screen.getByRole("button", { name: SAVE_TO_LIST_LABEL }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("saved_ndas_save", {
        id: "a1",
        title: "Board NDA",
        text: "Board terms, edited.",
      }),
    );
    // Saving to the list never touches the link.
    expect(invokeMock).not.toHaveBeenCalledWith("share_set_nda", expect.anything());
  });

  it("renames and deletes saved NDAs, asking in the row before a delete", async () => {
    answer({
      share_get_nda: () => OFF,
      saved_ndas_list: () => LIST,
      saved_ndas_rename: (a) => ({ ...LIST, ndas: [{ ...BOARD, title: String(a.title) }, MUTUAL] }),
      saved_ndas_remove: (a) => ({ ...LIST, ndas: LIST.ndas.filter((n) => n.id !== a.id) }),
    });
    await openBox();
    await openPicker();
    fireEvent.click(await screen.findByRole("menuitem", { name: MANAGE_LABEL }));
    expect(await screen.findByTestId("saved-ndas-manager")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Rename Board NDA" }));
    const name = screen.getByRole("textbox", { name: "Name for Board NDA" });
    fireEvent.change(name, { target: { value: "Board, 2027" } });
    fireEvent.keyDown(name, { key: "Enter" });
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("saved_ndas_rename", { id: "a1", title: "Board, 2027" }));
    expect(await screen.findByText("Board, 2027")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Delete Mutual NDA" }));
    expect(screen.getByText('Delete "Mutual NDA"?')).toBeInTheDocument();
    expect(invokeMock).not.toHaveBeenCalledWith("saved_ndas_remove", expect.anything());
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("saved_ndas_remove", { id: "b2" }));
    await waitFor(() => expect(screen.queryByText("Mutual NDA")).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByTestId("saved-ndas-manager")).toBeNull();
    expect(screen.getByRole("button", { name: CHOOSE_NDA_LABEL })).toBeInTheDocument();
  });

  it("offers nothing of the list while it is closed here (a locked Drive) or the read fails", async () => {
    answer({ share_get_nda: () => OFF, saved_ndas_list: () => ({ offered: true, open: false, ndas: [BOARD] }) });
    const box = await openBox();
    await waitFor(() => expect(invokeMock.mock.calls.map((c) => c[0])).toContain("saved_ndas_list"));
    fireEvent.change(box, { target: { value: "Some text" } });
    expect(screen.queryByRole("button", { name: CHOOSE_NDA_LABEL })).toBeNull();
    expect(screen.queryByRole("button", { name: SAVE_TO_LIST_LABEL })).toBeNull();
    // The link's own Save is unaffected.
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
  });

  it("shows Rust's words when the list can't take another", async () => {
    const full = "Your saved NDAs are full. Delete one to save another.";
    answer({
      share_get_nda: () => OFF,
      saved_ndas_list: () => LIST,
      saved_ndas_save: () => {
        throw { kind: "Validation", message: full };
      },
    });
    const box = await openBox();
    await screen.findByRole("button", { name: CHOOSE_NDA_LABEL });
    fireEvent.change(box, { target: { value: "One more" } });
    fireEvent.click(screen.getByRole("button", { name: SAVE_TO_LIST_LABEL }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(full));
  });
});
