import { act, fireEvent, render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useFrameFocusReturn } from "../useFrameFocusReturn";

/**
 * The parent's whole view of a sandboxed frame is focus and `window` `blur`,
 * so these drive exactly that: a press inside a frame is "the frame takes
 * focus and the window blurs", and the keys the hook reacts to are the ones
 * that reach the parent while the host has focus.
 */
const DELAY_MS = 120;
const LEND_MS = 2000;

function Harness() {
  const hostRef = useRef<HTMLDivElement>(null);
  useFrameFocusReturn(hostRef, { delayMs: DELAY_MS, lendMs: LEND_MS });
  return (
    <>
      <div ref={hostRef} tabIndex={-1} data-testid="host">
        <iframe title="page" sandbox="" srcDoc="<p>Selectable text</p>" />
      </div>
      <input aria-label="elsewhere" />
    </>
  );
}

function setup() {
  const view = render(<Harness />);
  const host = view.getByTestId("host");
  const frame = view.container.querySelector("iframe") as HTMLIFrameElement;
  const field = view.getByLabelText("elsewhere");
  return { host, frame, field };
}

/** A press or drag inside the frame, as the parent sees it. */
function pressInFrame(frame: HTMLIFrameElement) {
  act(() => {
    frame.focus();
    window.dispatchEvent(new Event("blur"));
  });
}

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

describe("useFrameFocusReturn", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("hands focus back to the host after a press in the frame, so Escape reaches the viewer", () => {
    const { host, frame } = setup();
    pressInFrame(frame);
    // The click's own default actions (word selection) run first.
    advance(DELAY_MS - 1);
    expect(document.activeElement).toBe(frame);
    advance(1);
    expect(document.activeElement).toBe(host);

    const viewerKeyDown = vi.fn();
    window.addEventListener("keydown", viewerKeyDown);
    try {
      fireEvent.keyDown(host, { key: "Escape" });
      expect(viewerKeyDown).toHaveBeenCalledWith(expect.objectContaining({ key: "Escape" }));
    } finally {
      window.removeEventListener("keydown", viewerKeyDown);
    }
  });

  it.each(["Meta", "Control"])(
    "lends focus to the clicked frame when %s goes down, so the copy shortcut copies its selection",
    (key) => {
      const { host, frame } = setup();
      pressInFrame(frame);
      advance(DELAY_MS);
      expect(document.activeElement).toBe(host);

      // Cmd/Ctrl first: the engine copies only from the focused frame, and
      // focusing the frame brings back the selection it kept.
      fireEvent.keyDown(host, { key });
      expect(document.activeElement).toBe(frame);
    },
  );

  it("does not take a lent focus back after the click delay, only after the lend", () => {
    const { host, frame } = setup();
    pressInFrame(frame);
    advance(DELAY_MS);

    fireEvent.keyDown(host, { key: "Meta" });
    // Focusing the frame blurs the window; that is not a new click.
    act(() => {
      window.dispatchEvent(new Event("blur"));
    });
    advance(DELAY_MS * 5);
    expect(document.activeElement).toBe(frame);

    // The parent cannot see the shortcut end, so the lend is bounded and
    // Escape and the arrow keys come back.
    advance(LEND_MS);
    expect(document.activeElement).toBe(host);
  });

  it("returns focus after a lend even when the engine sends no window blur", () => {
    const { host, frame } = setup();
    pressInFrame(frame);
    advance(DELAY_MS);
    fireEvent.keyDown(host, { key: "Control" });
    expect(document.activeElement).toBe(frame);
    advance(LEND_MS);
    expect(document.activeElement).toBe(host);
  });

  it("lends focus only for Cmd or Ctrl, and not on key repeat", () => {
    const { host, frame } = setup();
    pressInFrame(frame);
    advance(DELAY_MS);

    for (const key of ["Escape", "ArrowRight", "ArrowLeft", "c", "Shift", "Alt"]) {
      fireEvent.keyDown(host, { key });
      expect(document.activeElement).toBe(host);
    }
    fireEvent.keyDown(host, { key: "Meta", repeat: true });
    expect(document.activeElement).toBe(host);
  });

  it("lends nothing before the frame was clicked", () => {
    const { host } = setup();
    act(() => host.focus());
    fireEvent.keyDown(host, { key: "Meta" });
    expect(document.activeElement).toBe(host);
  });

  it("leaves a field elsewhere with its own shortcuts", () => {
    const { frame, field } = setup();
    pressInFrame(frame);
    advance(DELAY_MS);

    act(() => field.focus());
    fireEvent.keyDown(field, { key: "Meta" });
    expect(document.activeElement).toBe(field);
  });

  it("stops returning focus once the window gets focus back some other way", () => {
    const { frame, field } = setup();
    pressInFrame(frame);
    act(() => {
      field.focus();
      window.dispatchEvent(new Event("focus"));
    });
    advance(DELAY_MS * 2);
    expect(document.activeElement).toBe(field);
  });
});
