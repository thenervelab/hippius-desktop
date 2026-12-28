import { describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";

let query = "";
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(query),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/files",
}));

import { useDriveRouteState } from "../useDriveRouteState";

const stateAt = (search: string) => {
  query = search;
  return renderHook(() => useDriveRouteState()).result.current;
};

describe("the Drive page, opened on a URL", () => {
  it("starts on the folder list without a folder", () => {
    expect(stateAt("").isOnLocalView).toBe(true);
  });

  it("is inside the folder the URL names, as after Back from Settings or a reload", () => {
    const state = stateAt("folderName=Website&subFolderPath=Projects%2FWebsite");
    expect(state.isNested).toBe(true);
    expect(state.isOnLocalView).toBe(false);
  });
});
