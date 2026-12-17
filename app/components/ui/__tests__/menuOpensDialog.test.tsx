// A dialog opened from a menu, and closed again while the menu is still
// fading out. Both turn the page's clicks off while they are open; whichever
// leaves last has to turn them on again, or the window is dead until a reload
// (@radix-ui/react-dismissable-layer before 1.1.12, see package.json's
// overrides).
import { useState, type ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import TableActionMenu from "@/components/ui/alt-table/TableActionMenu";
import Dialog from "@/components/ui/Dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import PointerMenu from "@/components/ui/context-menu/PointerMenu";

type OpenDialog = () => void;

const MENUS: Record<string, (open: OpenDialog) => ReactNode> = {
  "a three dots menu": (open) => (
    <TableActionMenu dropdownTitle="" items={[{ icon: null, itemTitle: "Rename", onItemClick: open }]}>
      <button>Menu</button>
    </TableActionMenu>
  ),
  "a dropdown such as + New": (open) => (
    <DropdownMenu>
      <DropdownMenuTrigger>Menu</DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem onSelect={open}>Rename</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  ),
  "a right click menu": (open) => <RightClick open={open} />,
};

function RightClick({ open }: { open: OpenDialog }) {
  const [shown, setShown] = useState(false);
  return (
    <>
      <button onClick={() => setShown(true)}>Menu</button>
      {shown && (
        <PointerMenu
          x={10}
          y={10}
          label="Actions"
          onClose={() => setShown(false)}
          items={[{ icon: null, itemTitle: "Rename", onItemClick: open }]}
        />
      )}
    </>
  );
}

function Page({ menu }: { menu: (open: OpenDialog) => ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {menu(() => setOpen(true))}
      <Dialog open={open} onClose={() => setOpen(false)} title="Rename">
        <input aria-label="Name" />
      </Dialog>
    </>
  );
}

const CLOSE: Record<string, (dialog: HTMLElement) => void> = {
  "its close button": () => fireEvent.click(screen.getByRole("button", { name: "Close" })),
  Escape: (dialog) => fireEvent.keyDown(dialog, { key: "Escape" }),
  "a click outside its card": (dialog) => fireEvent.click(dialog),
};

beforeEach(() => {
  // jsdom runs no animations, so a menu would leave at once and hide the bug.
  const real = window.getComputedStyle.bind(window);
  vi.spyOn(window, "getComputedStyle").mockImplementation((el, pseudo) => {
    const style = real(el, pseudo);
    if (el.getAttribute("role") !== "menu") return style;
    const animationName = el.getAttribute("data-state") === "open" ? "enter" : "exit";
    return new Proxy(style, {
      get: (target, key) => {
        if (key === "animationName") return animationName;
        const value: unknown = Reflect.get(target, key, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.body.style.pointerEvents = "";
});

describe.each(Object.entries(MENUS))("a dialog opened from %s", (_menu, menu) => {
  it.each(Object.entries(CLOSE))("leaves the page clickable when %s closes it early", (_way, close) => {
    render(<Page menu={menu} />);
    const opener = screen.getByRole("button", { name: "Menu" });
    fireEvent.click(opener); // the right click menu's stand-in
    fireEvent.keyDown(opener, { key: "Enter" });
    const list = screen.getByRole("menu");
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));

    close(screen.getByRole("dialog"));
    expect(screen.queryByRole("dialog")).toBeNull();

    // The menu's fade ends only now.
    act(() => {
      if (list.isConnected) fireEvent(list, Object.assign(new Event("animationend"), { animationName: "exit" }));
    });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.body.style.pointerEvents).not.toBe("none");
  });
});

describe("a name field in a dialog opened from a menu", () => {
  it("keeps what is selected in it when the menu has faded", async () => {
    function Rename() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <TableActionMenu dropdownTitle="" items={[{ icon: null, itemTitle: "Rename", onItemClick: () => setOpen(true) }]}>
            <button>Menu</button>
          </TableActionMenu>
          <Dialog open={open} onClose={() => setOpen(false)} title="Rename">
            <input aria-label="Name" defaultValue="Plan.pdf" />
          </Dialog>
        </>
      );
    }
    render(<Rename />);
    fireEvent.keyDown(screen.getByRole("button", { name: "Menu" }), { key: "Enter" });
    const list = screen.getByRole("menu");
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    const field = screen.getByLabelText<HTMLInputElement>("Name");
    field.focus();
    field.setSelectionRange(0, 4);

    act(() => void fireEvent(list, Object.assign(new Event("animationend"), { animationName: "exit" })));
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(document.activeElement).toBe(field);
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, 4]);
  });
});
