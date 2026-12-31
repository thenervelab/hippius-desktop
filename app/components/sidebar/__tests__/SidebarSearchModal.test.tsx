// The search palette for keyboard and screen reader users: Tab stays in it,
// closing gives focus back, the highlighted row is the field's active
// option, and each row says which drive and folder the file is in.
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";

import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";

const recent = [
  { name: "report.pdf", actualFileName: "Work/report.pdf", label: "default", fileId: "1", createdAt: 1 },
  { name: "a.png", actualFileName: "a.png", label: "default", fileId: "2", createdAt: 1 },
] as FormattedUserFile[];

vi.mock("@/app/lib/hooks/useGlobalFileSearch", () => ({
  useGlobalFileSearch: () => ({ data: [], isFetching: false, isError: false, refetch: vi.fn() }),
}));
vi.mock("@/app/lib/hooks/useRecentUploads", () => ({
  default: () => ({ data: recent, isLoading: false, isError: false, error: null, refetch: vi.fn() }),
}));
vi.mock("@/app/lib/hooks/useUnclearDrives", () => ({ useUnclearDrives: () => new Set<string>() }));

import SidebarSearchModal from "../SidebarSearchModal";
import { driveStatusesAtom } from "@/app/lib/global-atoms/unpinAtoms";

function renderPalette(returnFocusTo?: React.RefObject<HTMLElement | null>) {
  const store = createStore();
  store.set(driveStatusesAtom, new Map([["default", { folderName: "My Drive" }]]) as never);
  return render(
    <Provider store={store}>
      <SidebarSearchModal onClose={vi.fn()} accountId="5Me" onSelect={vi.fn()} returnFocusTo={returnFocusTo} />
    </Provider>,
  );
}

describe("the search palette", () => {
  it("shows each row's drive and folder under its name", () => {
    renderPalette();
    expect(screen.getByText("My Drive / Work")).toBeInTheDocument();
    expect(screen.getByText("My Drive")).toBeInTheDocument();
  });

  it("says in one line that nothing matches a search with no results", async () => {
    renderPalette();
    fireEvent.change(screen.getByRole("combobox", { name: "Search files" }), { target: { value: "zebra" } });
    expect(await screen.findByText("Nothing matches “zebra”")).toBeInTheDocument();
    expect(screen.queryByText(/Try a different search term/)).not.toBeInTheDocument();
  });

  it("heads the latest files Recent uploads", () => {
    renderPalette();
    expect(screen.getByText("Recent uploads")).toBeInTheDocument();
    expect(screen.getByRole("listbox", { name: "Recent uploads" })).toBeInTheDocument();
  });

  it("makes the highlighted row the field's active option", () => {
    renderPalette();
    const field = screen.getByRole("combobox", { name: "Search files" });
    const options = screen.getAllByRole("option");
    expect(field).toHaveAttribute("aria-activedescendant", options[0].id);
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(field, { key: "ArrowDown" });
    expect(field).toHaveAttribute("aria-activedescendant", options[1].id);
    expect(options[1]).toHaveAttribute("aria-selected", "true");
  });

  it("keeps Tab inside, between the field and Clear", () => {
    renderPalette();
    const field = screen.getByRole("combobox", { name: "Search files" });
    fireEvent.change(field, { target: { value: "rep" } });
    const clear = screen.getByRole("button", { name: "Clear search" });
    clear.focus();
    fireEvent.keyDown(clear, { key: "Tab" });
    expect(field).toHaveFocus();
    fireEvent.keyDown(field, { key: "Tab", shiftKey: true });
    expect(clear).toHaveFocus();
  });

  it("gives focus back to what had it when it closes", () => {
    const opener = document.createElement("button");
    document.body.appendChild(opener);
    opener.focus();
    const { unmount } = renderPalette();
    expect(screen.getByRole("combobox")).toHaveFocus();
    act(() => unmount());
    expect(opener).toHaveFocus();
    opener.remove();
  });

  it("gives focus to the Search files field when it was opened by a shortcut", () => {
    (document.activeElement as HTMLElement | null)?.blur();
    expect(document.activeElement).toBe(document.body);
    const trigger = document.createElement("button");
    document.body.appendChild(trigger);
    const palette = renderPalette({ current: trigger });
    act(() => palette.unmount());
    expect(trigger).toHaveFocus();
    trigger.remove();
  });
});
