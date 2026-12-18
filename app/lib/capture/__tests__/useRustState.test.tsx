import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

const tauri = await vi.hoisted(async () => {
  const { makeTauriMock } = await import("@/app/lib/test-utils/tauriMock");
  return makeTauriMock();
});
vi.mock("@tauri-apps/api/core", () => tauri.core);
vi.mock("@tauri-apps/api/event", () => tauri.event);

import { answerOrder, hasNewerSeq, useRustState } from "../useRustState";

/** A read that answers when told to. */
function later<T>() {
  let answer: (value: T) => void = () => undefined;
  const read = vi.fn(() => new Promise<T>((r) => (answer = r)));
  return { read, answer: (value: T) => act(async () => answer(value)) };
}
/** Stable, as the app's own read functions are. */
const readFirst = () => Promise.resolve("first");
const settled = () => act(async () => undefined);

beforeEach(() => tauri.reset());

describe("answerOrder", () => {
  it("drops an answer once one asked for later is shown, and only then", () => {
    const ask = answerOrder();
    const first = ask();
    const second = ask();
    const third = ask();
    expect(second()).toBe(true);
    expect(first()).toBe(false);
    expect(third()).toBe(true);
  });

  it("keeps an earlier answer while the later one is still out", () => {
    const ask = answerOrder();
    const first = ask();
    ask();
    expect(first()).toBe(true);
  });
});

describe("useRustState", () => {
  it("gives way to an event that landed before the first read answered", async () => {
    const { read, answer } = later<string>();
    const { result } = renderHook(() => useRustState(read, "state_changed"));
    await settled();
    await act(() => tauri.emitEvent("state_changed", "from the event"));
    await answer("from the read");
    expect(result.current.value).toBe("from the event");
  });

  // A change between the read and a listener still registering would be lost.
  it("reads only once its listener is registered", async () => {
    let registered: () => void = () => undefined;
    tauri.event.listen.mockImplementationOnce(() => new Promise((r) => (registered = () => r(() => undefined))));
    const { read } = later<string>();
    renderHook(() => useRustState(read, "state_changed"));
    await settled();
    expect(read).not.toHaveBeenCalled();
    await act(async () => registered());
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("drops a command's reply that an event overtook, and takes one nothing overtook", async () => {
    const { result } = renderHook(() => useRustState(readFirst, "state_changed"));
    await settled();
    const command = later<string>();
    const asked = result.current.answer(command.read());
    await act(() => tauri.emitEvent("state_changed", "newer"));
    await command.answer("the reply");
    await asked;
    expect(result.current.value).toBe("newer");
    await act(() => result.current.answer(Promise.resolve("the next reply")));
    expect(result.current.value).toBe("the next reply");
  });

  it("goes by Rust's number where it sends one, whatever arrives last", async () => {
    const { read, answer } = later<{ seq: number }>();
    const { result } = renderHook(() => useRustState(read, "state_changed", hasNewerSeq));
    await settled();
    await act(() => tauri.emitEvent("state_changed", { seq: 4 }));
    await act(() => tauri.emitEvent("state_changed", { seq: 3 }));
    expect(result.current.value).toEqual({ seq: 4 });
    // Read after that event was sent: asked for earlier, but newer.
    await answer({ seq: 5 });
    expect(result.current.value).toEqual({ seq: 5 });
  });
});
