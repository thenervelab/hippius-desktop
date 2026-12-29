import React from "react";
import { act, renderHook } from "@testing-library/react";
import { Provider, createStore } from "jotai";
import { describe, expect, it } from "vitest";

import { useSessionSort } from "../sessionSort";

describe("useSessionSort", () => {
  it("keeps each page's order apart, and keeps it when the page comes back", () => {
    const store = createStore();
    const wrapper = ({ children }: { children: React.ReactNode }) => <Provider store={store}>{children}</Provider>;
    const drive = renderHook(() => useSessionSort("drive:/files"), { wrapper });
    act(() => drive.result.current[1]([{ id: "size", desc: true }]));
    drive.unmount();

    const overview = renderHook(() => useSessionSort("overview"), { wrapper });
    expect(overview.result.current[0]).toEqual([]);

    // Leaving My Drive and coming back keeps "Size, largest first".
    const back = renderHook(() => useSessionSort("drive:/files"), { wrapper });
    expect(back.result.current[0]).toEqual([{ id: "size", desc: true }]);
  });
});
