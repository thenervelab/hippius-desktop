// The main window is kept out of screen capture while a secret is on screen
// (F-26). These pin the hook's half: it asks Rust on show, always lets go on
// hide and unmount (also after a failed "on" and after a render error), and
// never lets an "off" overtake its own "on".

import React, { Component, useState } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, fireEvent, screen } from "@testing-library/react";

const tauri = await vi.hoisted(async () => {
  const { makeTauriMock } = await import("@/app/lib/test-utils/tauriMock");
  return makeTauriMock();
});
vi.mock("@tauri-apps/api/core", () => tauri.core);

import {
  captureProtectionSettled,
  resetMainWindowCaptureProtection,
  useMainWindowCaptureProtection,
} from "../useMainWindowCaptureProtection";

const COMMAND = "set_main_window_capture_protected";

type Call = { page: string; holder: string; protected: boolean };

function calls(): Call[] {
  return tauri.core.invoke.mock.calls
    .filter(([cmd]) => cmd === COMMAND)
    .map(([, args]) => args as Call);
}

function Holder({ active }: { active: boolean }) {
  useMainWindowCaptureProtection(active);
  return null;
}

async function settle() {
  await act(async () => {
    await captureProtectionSettled();
  });
}

beforeEach(() => {
  tauri.reset();
  tauri.onInvoke(COMMAND, (args) => ({
    protected: (args as Call).protected,
    supported: true,
  }));
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useMainWindowCaptureProtection", () => {
  it("asks nothing while inactive", async () => {
    render(<Holder active={false} />);
    await settle();
    expect(calls()).toEqual([]);
  });

  it("turns protection on while active and off when it goes inactive", async () => {
    const { rerender } = render(<Holder active />);
    await settle();
    expect(calls().map((c) => c.protected)).toEqual([true]);

    rerender(<Holder active={false} />);
    await settle();
    expect(calls().map((c) => c.protected)).toEqual([true, false]);
    expect(calls()[0].holder).toBe(calls()[1].holder);
    expect(calls()[0].page).toBe(calls()[1].page);
  });

  it("turns protection off on unmount", async () => {
    const { unmount } = render(<Holder active />);
    await settle();
    unmount();
    await settle();
    expect(calls().map((c) => c.protected)).toEqual([true, false]);
  });

  it("gives each surface its own holder", async () => {
    render(
      <>
        <Holder active />
        <Holder active />
      </>
    );
    await settle();
    const [a, b] = calls();
    expect(a.holder).not.toBe(b.holder);
  });

  it("still turns off after a failed on, without throwing", async () => {
    tauri.onInvoke(COMMAND, (args) => {
      if ((args as Call).protected) throw new Error("no window");
      return { protected: false, supported: true };
    });
    const { unmount } = render(<Holder active />);
    await settle();
    expect(console.warn).toHaveBeenCalled();
    unmount();
    await settle();
    expect(calls().map((c) => c.protected)).toEqual([true, false]);
  });

  it("never sends the off before its on has been answered", async () => {
    let answerOn: (() => void) | null = null;
    tauri.onInvoke(COMMAND, (args) => {
      if ((args as Call).protected) {
        return new Promise((resolve) => {
          answerOn = () => resolve({ protected: true, supported: true });
        });
      }
      return { protected: false, supported: true };
    });
    const { unmount } = render(<Holder active />);
    // Closed while the "on" is still in flight.
    unmount();
    await act(async () => {
      await Promise.resolve();
    });
    expect(calls().map((c) => c.protected)).toEqual([true]);
    await act(async () => {
      answerOn?.();
    });
    await settle();
    expect(calls().map((c) => c.protected)).toEqual([true, false]);
  });

  it("turns off when a render error unmounts the surface", async () => {
    class Boundary extends Component<
      { children: React.ReactNode },
      { failed: boolean }
    > {
      state = { failed: false };
      static getDerivedStateFromError() {
        return { failed: true };
      }
      render() {
        return this.state.failed ? <p>failed</p> : this.props.children;
      }
    }
    function Bomb({ explode }: { explode: boolean }) {
      if (explode) throw new Error("render failed");
      return null;
    }
    function Surface() {
      const [explode, setExplode] = useState(false);
      useMainWindowCaptureProtection(true);
      return (
        <>
          <button onClick={() => setExplode(true)}>explode</button>
          <Bomb explode={explode} />
        </>
      );
    }
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <Boundary>
        <Surface />
      </Boundary>
    );
    await settle();
    fireEvent.click(screen.getByText("explode"));
    await settle();
    expect(screen.getByText("failed")).toBeTruthy();
    expect(calls().map((c) => c.protected)).toEqual([true, false]);
  });

  it("logs once where the platform cannot protect the window", async () => {
    tauri.onInvoke(COMMAND, () => ({ protected: false, supported: false }));
    const { rerender } = render(<Holder active />);
    await settle();
    rerender(<Holder active={false} />);
    rerender(<Holder active />);
    await settle();
    expect(console.info).toHaveBeenCalledTimes(1);
  });

  it("the page-load reset asks for off from this page", async () => {
    render(<Holder active />);
    await settle();
    await act(async () => {
      await resetMainWindowCaptureProtection();
    });
    const [on, reset] = calls();
    expect(reset.protected).toBe(false);
    expect(reset.page).toBe(on.page);
    expect(reset.holder).not.toBe(on.holder);
  });
});
