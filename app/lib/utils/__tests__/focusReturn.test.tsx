import { describe, it, expect, afterEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { useState } from "react";

import { focusReturnTarget, returnFocus } from "../focus-return";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

// Where focus goes when a dialog opened from state closes: back to what
// opened it, unless the page has already put it somewhere on purpose.

// Plain DOM for the unit cases, removed after each; rendered trees are
// unmounted by Testing Library's own cleanup.
const added: HTMLElement[] = [];
function html(markup: string) {
  const host = document.createElement("div");
  host.innerHTML = markup;
  document.body.appendChild(host);
  added.push(host);
}

afterEach(() => {
  for (const host of added.splice(0)) host.remove();
  (document.activeElement as HTMLElement | null)?.blur?.();
});

function closeEvent() {
  return new Event("focusScope.autoFocusOnUnmount", { cancelable: true });
}

describe("returnFocus", () => {
  it("focuses the opener when focus fell to the page body", () => {
    html(`<button id="opener">Open</button>`);
    const opener = document.getElementById("opener") as HTMLElement;
    const event = closeEvent();
    returnFocus(opener, event);
    expect(opener).toHaveFocus();
    expect(event.defaultPrevented).toBe(true);
  });

  it("leaves focus where the page put it after the dialog closed", () => {
    html(`<button id="opener">Open</button><button id="restore">Restore</button>`);
    const opener = document.getElementById("opener") as HTMLElement;
    const restore = document.getElementById("restore") as HTMLElement;
    restore.focus();
    const event = closeEvent();
    returnFocus(opener, event);
    expect(restore).toHaveFocus();
    // Radix must not move it either.
    expect(event.defaultPrevented).toBe(true);
  });

  it("leaves it to Radix when the opener is gone", () => {
    const gone = document.createElement("button");
    const event = closeEvent();
    returnFocus(gone, event);
    expect(event.defaultPrevented).toBe(false);
  });
});

describe("focusReturnTarget", () => {
  it("is nothing when nothing is focused", () => {
    expect(focusReturnTarget()).toBeNull();
  });

  it("stands a menu item in for the button that opened its menu", async () => {
    render(
      <DropdownMenu>
        <DropdownMenuTrigger>Actions</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Rename</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    );
    const trigger = screen.getByRole("button", { name: "Actions" });
    fireEvent.keyDown(trigger, { key: "Enter" });
    const item = await screen.findByRole("menuitem", { name: "Rename" });
    act(() => item.focus());
    expect(focusReturnTarget()).toBe(trigger);
  });
});

function Opened() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Delete
      </button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Delete it?"
        description="This cannot be undone."
        cancelText="Keep"
        confirmText="Delete"
        variant="danger"
        onConfirm={() => setOpen(false)}
      />
    </>
  );
}

describe("ConfirmDialog focus on close", () => {
  it("gives focus back to the button that opened it", async () => {
    render(<Opened />);
    const opener = screen.getByRole("button", { name: "Delete" });
    act(() => opener.focus());
    fireEvent.click(opener);
    fireEvent.click(await screen.findByRole("button", { name: "Keep" }));
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    expect(opener).toHaveFocus();
  });
});
