import { act, renderHook, waitFor } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { useInstantSave } from "../useInstantSave";

type Choices = { a: boolean; b: boolean };

/** A store that answers each save when told to. */
function setup(initial: Choices | null) {
  const sent: Choices[] = [];
  const answers: Array<(ok: boolean) => void> = [];
  const onFailed = vi.fn();
  const { result } = renderHook(() => {
    const [saved, setSaved] = useState(initial);
    return useInstantSave<Choices>(
      saved,
      (next) => {
        sent.push(next);
        return new Promise<void>((resolve, reject) =>
          answers.push((ok) => {
            if (!ok) return reject(new Error("refused"));
            setSaved(next);
            resolve();
          }),
        );
      },
      onFailed,
    );
  });
  const answer = (ok: boolean) => act(async () => answers.shift()!(ok));
  return { result, sent, answer, onFailed };
}

describe("a switch that saves as it changes", () => {
  it("shows the change at once, and sends what changed meanwhile after it", async () => {
    const { result, sent, answer } = setup({ a: false, b: false });
    act(() => result.current.change({ a: true }));
    act(() => result.current.change({ b: true }));
    act(() => result.current.change({ a: false }));
    expect(result.current.shown).toEqual({ a: false, b: true });
    expect(sent).toEqual([{ a: true, b: false }]);

    await answer(true);
    expect(sent).toEqual([{ a: true, b: false }, { a: false, b: true }]);
    expect(result.current.shown).toEqual({ a: false, b: true });
    await answer(true);
    expect(result.current.shown).toEqual({ a: false, b: true });
  });

  it("goes back to what is saved when a save is refused, and can be tried again", async () => {
    const { result, sent, answer, onFailed } = setup({ a: false, b: false });
    act(() => result.current.change({ a: true }));
    await answer(true);
    act(() => result.current.change({ b: true }));
    await answer(false);
    expect(onFailed).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(result.current.shown).toEqual({ a: true, b: false }));
    act(() => result.current.change({ b: true }));
    expect(sent.at(-1)).toEqual({ a: true, b: true });
  });

  it("sends nothing before the saved values are known", () => {
    const { result, sent } = setup(null);
    act(() => result.current.change({ a: true }));
    expect(sent).toEqual([]);
    expect(result.current.shown).toBeNull();
  });
});
