// A double click on a button that opens or closes a dialog is one answer: its
// second click may not close the new dialog, press a button in it, or act on
// what the closed dialog uncovered.
import { useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import ConfirmDialog from "@/components/ui/ConfirmDialog";
import Dialog from "@/components/ui/Dialog";

const behind = vi.fn();
const confirmed = vi.fn();

function Page({ confirm = false }: { confirm?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>Ask</button>
      <button onClick={behind}>Behind</button>
      {confirm ? (
        <ConfirmDialog open={open} onOpenChange={setOpen} title="Sure?" description="" confirmText="Yes" onConfirm={confirmed} />
      ) : (
        <Dialog open={open} onClose={() => setOpen(false)} title="Sure?">
          <p>Body</p>
          {/* Takes the focus itself, as the taken name question's does. */}
          <button autoFocus>Keep both</button>
        </Dialog>
      )}
    </>
  );
}

const button = (name: string) => screen.getByRole("button", { name, hidden: true });
const first = (el: Element) => fireEvent.click(el, { detail: 1 });
const second = (el: Element) => fireEvent.click(el, { detail: 2 });
/** Past the close's own tick, and past the double click. */
const later = (ms: number) => act(() => vi.advanceTimersByTime(ms));

beforeEach(() => {
  vi.useFakeTimers();
  behind.mockClear();
  confirmed.mockClear();
});
afterEach(() => {
  cleanup();
  vi.advanceTimersByTime(1000);
  vi.useRealTimers();
});

describe("the second click of a double click", () => {
  it("does not close the dialog the first one opened", () => {
    render(<Page />);
    first(button("Ask"));
    second(screen.getByRole("dialog"));
    expect(screen.queryByRole("dialog")).not.toBeNull();
    first(screen.getByRole("dialog"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not answer a question that has just been asked", () => {
    render(<Page confirm />);
    first(button("Ask"));
    second(button("Yes"));
    expect(confirmed).not.toHaveBeenCalled();
    first(button("Yes"));
    expect(confirmed).toHaveBeenCalledTimes(1);
  });

  it("does not reach the page a closed dialog uncovers, and a new click does", () => {
    render(<Page />);
    first(button("Ask"));
    later(1000);
    first(screen.getByRole("dialog"));
    later(1);
    second(button("Behind"));
    expect(behind).not.toHaveBeenCalled();
    first(button("Behind"));
    later(1000);
    second(button("Behind"));
    expect(behind).toHaveBeenCalledTimes(2);
  });
});
