// The list's model, as the Drive web app has it: click, Cmd or Ctrl, Shift,
// double click, the arrows, Enter, F2, Escape and the empty page.
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

import { FileSelectionProvider, selectionKey, useFileSelection } from "@/app/contexts/FileSelectionContext";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { RowSelectionArea, useSelectableRow } from "../RowSelection";

Element.prototype.scrollIntoView = vi.fn();

const file = (name: string) => ({ name, actualFileName: name, label: "w", isAssigned: true }) as FormattedUserFile;
const opened = vi.fn();
const renamed = vi.fn();

function Row({ name, selectable = true }: { name: string; selectable?: boolean }) {
  const { toggleFileSelection, isFileSelected } = useFileSelection();
  const f = file(name);
  const row = useSelectableRow(selectionKey(f), {
    file: f,
    selectable,
    toggle: () => toggleFileSelection(f),
    open: () => opened(name),
    rename: () => renamed(name),
  });
  return (
    <div data-testid={name} tabIndex={-1} aria-selected={isFileSelected(f)} {...row}>
      <button type="button" data-row-name onClick={(e) => !e.metaKey && e.stopPropagation()}>{`open ${name}`}</button>
      <button type="button">{`menu ${name}`}</button>
    </div>
  );
}

function List() {
  return (
    <FileSelectionProvider>
      <p>empty page</p>
      <RowSelectionArea>
        {["a", "b", "c", "d"].map((name) => (
          <Row key={name} name={name} />
        ))}
        <Row name="busy" selectable={false} />
      </RowSelectionArea>
    </FileSelectionProvider>
  );
}

const picked = () =>
  ["a", "b", "c", "d", "busy"].filter((n) => screen.getByTestId(n).getAttribute("aria-selected") === "true").join("");
const click = (name: string, keys = {}) => fireEvent.click(screen.getByTestId(name), { detail: 1, ...keys });
const press = (key: string, keys = {}) => fireEvent.keyDown(document.activeElement ?? document.body, { key, ...keys });

describe("picking rows", () => {
  it("takes one with a click, adds with Cmd or Ctrl, and a range with Shift", () => {
    render(<List />);
    click("a");
    expect(picked()).toBe("a");
    click("c");
    expect(picked()).toBe("c");
    click("a", { metaKey: true });
    expect(picked()).toBe("ac");
    click("a", { ctrlKey: true });
    expect(picked()).toBe("c");
    click("b");
    click("d", { shiftKey: true });
    expect(picked()).toBe("bcd");
    click("c", { shiftKey: true });
    expect(picked()).toBe("bc");
  });

  it("marks no text on a Shift click or a double click", () => {
    render(<List />);
    const row = screen.getByTestId("a");
    // fireEvent answers false once the default is prevented.
    expect(fireEvent.mouseDown(row, { detail: 1 })).toBe(true);
    expect(fireEvent.mouseDown(row, { detail: 1, shiftKey: true })).toBe(false);
    expect(fireEvent.mouseDown(row, { detail: 2 })).toBe(false);
  });

  it("leaves a row's own controls, and a row that is on its way out, alone", () => {
    render(<List />);
    fireEvent.click(screen.getByText("menu a"));
    click("busy");
    expect(picked()).toBe("");
    // A name with Cmd held picks its row.
    fireEvent.click(screen.getByText("open b"), { metaKey: true });
    expect(picked()).toBe("b");
  });

  it("opens with a double click, but not from a control", () => {
    opened.mockClear();
    render(<List />);
    fireEvent.doubleClick(screen.getByText("menu a"));
    expect(opened).not.toHaveBeenCalled();
    fireEvent.doubleClick(screen.getByTestId("a"));
    expect(opened).toHaveBeenCalledWith("a");
  });

  it("lets go on the empty page and on Escape, and not on a control", () => {
    render(<List />);
    click("a");
    fireEvent.click(screen.getByText("menu b"));
    expect(picked()).toBe("a");
    fireEvent.click(screen.getByText("empty page"));
    expect(picked()).toBe("");
    click("a");
    press("Escape");
    expect(picked()).toBe("");
  });
});

describe("the keyboard", () => {
  it("moves with the arrows, extends with Shift, and takes all with Cmd or Ctrl and A", () => {
    render(<List />);
    click("b");
    press("ArrowDown");
    expect(picked()).toBe("c");
    expect(screen.getByTestId("c")).toHaveFocus();
    press("ArrowUp", { shiftKey: true });
    press("ArrowUp", { shiftKey: true });
    expect(picked()).toBe("abc");
    press("a", { metaKey: true });
    expect(picked()).toBe("abcd");
    press("End");
    expect(picked()).toBe("");
    press("Home");
    expect(picked()).toBe("a");
  });

  it("marks the row it is on for the keys alone, not for a click", () => {
    render(<List />);
    const area = screen.getByTestId("a").parentElement!;
    press("ArrowDown");
    expect(area).toHaveAttribute("data-row-keys");
    fireEvent.pointerDown(screen.getByTestId("c"));
    expect(area).not.toHaveAttribute("data-row-keys");
  });

  it("opens with Enter and renames with F2, on the row it is on", () => {
    opened.mockClear();
    render(<List />);
    click("c");
    press("Enter");
    press("F2");
    expect(opened).toHaveBeenCalledWith("c");
    expect(renamed).toHaveBeenCalledWith("c");
  });

  it("keeps Space on a row from scrolling the list, and leaves it to a row's own button", () => {
    render(<List />);
    click("b");
    press("ArrowDown");
    expect(document.activeElement).toBe(screen.getByTestId("c"));
    // fireEvent answers false when the default was prevented.
    expect(fireEvent.keyDown(screen.getByTestId("c"), { key: " " })).toBe(false);
    const own = screen.getByRole("button", { name: "menu c" });
    own.focus();
    expect(fireEvent.keyDown(own, { key: " " })).toBe(true);
  });

  it("leaves the keys to a field and to an open dialog", () => {
    render(
      <>
        <input aria-label="Search" />
        <List />
      </>,
    );
    click("b");
    screen.getByRole("textbox").focus();
    press("ArrowDown");
    expect(picked()).toBe("b");
    (document.activeElement as HTMLElement).blur();
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    document.body.append(dialog);
    press("ArrowDown");
    expect(picked()).toBe("b");
    dialog.remove();
  });
});

describe("a row that leaves the list", () => {
  function Changing({ names }: { names: string[] }) {
    return (
      <RowSelectionArea>
        {names.map((name) => (
          <Row key={name} name={name} />
        ))}
      </RowSelectionArea>
    );
  }
  const Count = () => <output>{useFileSelection().selectedFiles.map((f) => f.name).join("")}</output>;
  const page = (list: React.ReactNode) => (
    <FileSelectionProvider>
      {list}
      <Count />
    </FileSelectionProvider>
  );
  const settle = () => act(async () => {});

  it("leaves the selection, and the rest stays picked in any order", async () => {
    const { rerender } = render(page(<Changing names={["a", "b", "c"]} />));
    click("a");
    click("b", { metaKey: true });
    rerender(page(<Changing names={["c", "b"]} />));
    await settle();
    expect(screen.getByRole("status")).toHaveTextContent(/^b$/);
  });

  it("is not picked any more when another list takes over", async () => {
    const { rerender } = render(page(<Changing key="list" names={["a", "b"]} />));
    click("a");
    click("b", { metaKey: true });
    rerender(page(<Changing key="cards" names={["b", "c"]} />));
    await settle();
    expect(screen.getByRole("status")).toHaveTextContent(/^b$/);
  });
});
