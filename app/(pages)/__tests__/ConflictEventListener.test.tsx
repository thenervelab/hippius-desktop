import { describe, it, expect, vi, beforeEach } from "vitest";
import { render } from "@testing-library/react";
import { Provider, createStore } from "jotai";

import ConflictEventListener, { reviewTimeoutToast } from "../ConflictEventListener";
import { pendingConflictsAtom } from "@/app/lib/store/syncAtoms";
import { driveStatusesAtom, type DriveEntry } from "@/app/lib/global-atoms/unpinAtoms";
import type { StagedChanges } from "@/app/lib/types/syncTypes";

type Handler = (event: { payload: unknown }) => void;
const handlers = vi.hoisted(() => new Map<string, Handler>());
vi.mock("@/lib/utils/tauriListeners", () => ({
  registerTauriListeners: (pairs: [string, Handler][]) => {
    for (const [event, handler] of pairs) handlers.set(event, handler);
    return { cleanup: () => handlers.clear(), ready: Promise.resolve() };
  },
}));

const toastMock = vi.hoisted(() => ({ warning: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock }));

const staged: StagedChanges = {
  uploads: [],
  downloads: [],
  local_deletes: [],
  remote_deletes: [],
  conflicts: [{ file_id: "c1", path: "a.txt", conflict_type: "modify_modify", has_local: true, has_remote: true }],
  unchanged_count: 0,
};

function mount(withName: boolean) {
  const store = createStore();
  store.set(pendingConflictsAtom, new Map([["work", staged]]));
  if (withName) {
    const entry: DriveEntry = { folderName: "Work", path: "/Users/sam/Work", status: { kind: "active" } };
    store.set(driveStatusesAtom, new Map([["work", entry]]));
  }
  render(
    <Provider store={store}>
      <ConflictEventListener />
    </Provider>,
  );
  return store;
}

beforeEach(() => {
  handlers.clear();
  toastMock.warning.mockReset();
});

describe("review timeout", () => {
  it("says the files were left as they are, in plain words with no dash", () => {
    const { title, description } = reviewTimeoutToast("Work");
    expect(title).toBe("Conflicts in \u201cWork\u201d left as they are");
    expect(description).toBe("Nothing was overwritten. Hippius asks again on the next sync.");
    expect(`${title} ${description}`).not.toMatch(/[\u2013\u2014]|review mode|timed out/i);
  });

  it("names the drive the timeout was for and drops only its conflicts", () => {
    const store = mount(true);
    handlers.get("hcfs_review_mode_timeout")?.({ payload: { label: "work" } });
    expect(toastMock.warning).toHaveBeenCalledWith("Conflicts in \u201cWork\u201d left as they are", {
      description: "Nothing was overwritten. Hippius asks again on the next sync.",
      duration: 8000,
    });
    expect(store.get(pendingConflictsAtom).has("work")).toBe(false);
  });

  it("still says what happened when the drive's name is not known", () => {
    mount(false);
    handlers.get("hcfs_review_mode_timeout")?.({ payload: { label: "work" } });
    expect(toastMock.warning).toHaveBeenCalledWith("Conflicts left as they are", expect.any(Object));
  });
});
