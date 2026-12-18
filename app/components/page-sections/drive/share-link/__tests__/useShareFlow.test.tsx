// The share dialog's state machine on its own: what is shown before a link is
// made, which command makes it, and what a new session forgets. The dialog's
// rendering of it is covered by ShareFileModal.test.
import { useLayoutEffect, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { toast } from "sonner";

const shares = vi.hoisted(() => ({
  createShare: vi.fn(),
  createFolderShare: vi.fn(),
  createRemoteShare: vi.fn(),
  confirmFinderShare: vi.fn(),
  cancelFinderShare: vi.fn(),
  revokeFolderShare: vi.fn(),
  revokeShare: vi.fn(),
}));
vi.mock("@/app/lib/tauri/shares", () => shares);
const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const links = vi.hoisted(() => ({ link: null as null | Record<string, unknown>, loading: false, copy: vi.fn() }));
vi.mock("../../useExistingLinks", () => ({
  useExistingLinks: () => ({ linkFor: () => links.link, isLoadingFor: () => links.loading }),
}));
vi.mock("../../useCopyExistingLink", () => ({ useCopyExistingLink: () => links.copy }));

import { insufficientCreditsDialogOpenAtom } from "@/app/components/page-sections/drive/atoms/query-atoms";
import { finderShareAtom, shareModalFileAtom, type ShareModalTarget } from "@/app/lib/global-atoms/sharesAtoms";
import { BILLING_ROUTE } from "@/app/lib/routes";
import type { ShareChoice } from "@/app/lib/tauri/shares";
import { useShareFlow } from "../useShareFlow";

const CHOICE = { ttl: "7d", visibility: "public" } as ShareChoice;
const LINK = { shareToken: "tok", shareUrl: "https://x/s/tok#k=K", expiresAt: null };

const target = (name: string, over: Record<string, unknown> = {}) =>
  ({
    file: { name, actualFileName: name, label: "Drive", source: `/me/Drive/${name}`, ...over },
    relativePath: name,
  }) as unknown as ShareModalTarget;

function setup(initial: ShareModalTarget | null) {
  const store = createStore();
  store.set(shareModalFileAtom, initial);
  const wrapper = ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider>;
  const { result } = renderHook(() => useShareFlow(), { wrapper });
  return { store, flow: () => result.current };
}

async function confirm(flow: () => ReturnType<typeof useShareFlow>) {
  await act(async () => flow().onConfirmChoice(CHOICE, null));
}

beforeEach(() => {
  for (const mock of Object.values(shares)) mock.mockReset().mockResolvedValue(LINK);
  push.mockReset();
  links.link = null;
  links.loading = false;
  links.copy.mockReset();
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
  Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
});

describe("before a link is made", () => {
  it("is closed with nothing to share", () => {
    expect(setup(null).flow().open).toBe(false);
  });

  it("waits while the item's links are looked up, then shows the form when it has none", () => {
    links.loading = true;
    expect(setup(target("a.pdf")).flow().choosing).toBe("checking");
    links.loading = false;
    expect(setup(target("a.pdf")).flow().choosing).toBe("form");
  });

  it("leads with the link the item already has, until a new one is asked for", () => {
    links.link = { state: "ready", url: "https://x", shareToken: "old", manageRowIds: ["r1"] };
    const { flow, store } = setup(target("a.pdf"));
    expect(flow().choosing).toBe("existing");
    act(() => flow().existing!.onCopy());
    expect(links.copy).toHaveBeenCalledTimes(1);

    act(() => flow().existing!.onCreateAnother());
    expect(flow().choosing).toBe("form");

    // Asked for one item, not for the next.
    act(() => store.set(shareModalFileAtom, target("b.pdf")));
    expect(flow().choosing).toBe("existing");
  });

  it("closes before copying a locked link, whose unlock opens a dialog of its own", () => {
    links.link = { state: "locked", url: null, manageRowIds: [] };
    const { flow } = setup(target("a.pdf"));
    act(() => flow().existing!.onCopy());
    expect(flow().open).toBe(false);
    expect(links.copy).toHaveBeenCalled();
  });
});

describe("making the link", () => {
  it.each([
    ["a file synced here", {}, "createShare"],
    ["a folder", { isFolder: true }, "createFolderShare"],
    ["a file only on the server", { source: undefined, fileId: "f1" }, "createRemoteShare"],
  ] as const)("uses the command for %s", async (_what, over, command) => {
    const { flow } = setup(target("a", over));
    await confirm(flow);
    expect(shares[command]).toHaveBeenCalledTimes(1);
    for (const other of ["createShare", "createFolderShare", "createRemoteShare"] as const) {
      if (other !== command) expect(shares[other]).not.toHaveBeenCalled();
    }
    const state = flow().state;
    expect(state.kind === "done" && state.expiry).toEqual({
      ttl: "7d",
      by: command === "createFolderShare" ? "folder" : "file",
    });
  });

  it("copies the finished link once", async () => {
    const { flow } = setup(target("a.pdf"));
    await confirm(flow);
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith(LINK.shareUrl));
    expect(navigator.clipboard.writeText).toHaveBeenCalledTimes(1);
  });

  it("says whether the link was copied, for the button's tick", async () => {
    const { flow } = setup(target("a.pdf"));
    await confirm(flow);
    await expect(flow().onCopy()).resolves.toBe(true);
    vi.mocked(navigator.clipboard.writeText).mockRejectedValueOnce(new Error("denied"));
    await expect(flow().onCopy()).resolves.toBe(false);
    expect(toast.error).toHaveBeenCalledWith("Could not copy link: denied");
  });

  it("tries again with the same choice after a failure", async () => {
    shares.createShare.mockRejectedValueOnce(new Error("offline"));
    const { flow } = setup(target("a.pdf"));
    await confirm(flow);
    expect(flow().state.kind).toBe("error");
    await act(async () => flow().onRetry!());
    expect(shares.createShare).toHaveBeenCalledTimes(2);
    expect(shares.createShare.mock.calls[1][2]).toBe(CHOICE);
    expect(flow().state.kind).toBe("done");
  });

  it("hands a full plan to the plan dialog and closes", async () => {
    shares.createShare.mockRejectedValueOnce({ kind: "NotReady", subkind: "STORAGE_LIMIT_REACHED", message: "full" });
    const { flow, store } = setup(target("a.pdf"));
    await confirm(flow);
    expect(flow().open).toBe(false);
    expect(store.get(insufficientCreditsDialogOpenAtom)).toBe("sharing");
  });
});

const FINDER = (id: string, name: string, over: Record<string, unknown> = {}) =>
  ({
    kind: "choosing",
    id,
    name,
    isFolder: false,
    isFolderCopy: false,
    sizeBytes: null,
    sizePending: false,
    refusal: null,
    modifiedSecsAgo: null,
    ...over,
  }) as never;

/** A share of a.pdf that stays in flight until the test settles it. */
function startSlowShare() {
  let settle!: { resolve: (v: unknown) => void; reject: (e: unknown) => void };
  shares.createShare.mockImplementationOnce(
    () => new Promise((resolve, reject) => { settle = { resolve, reject }; }),
  );
  const { flow, store } = setup(target("a.pdf"));
  act(() => flow().onConfirmChoice(CHOICE, null));
  expect(flow().state.kind).toBe("running");
  return { flow, store, settle };
}

describe("a share whose dialog is gone", () => {
  it("never shows or copies its link under the item opened next, and says it was made", async () => {
    const { flow, store, settle } = startSlowShare();
    act(() => flow().close());
    act(() => store.set(shareModalFileAtom, target("b.pdf")));
    await act(async () => settle.resolve(LINK));

    expect(flow().filename).toBe("b.pdf");
    expect(flow().state.kind).toBe("choosing");
    expect(navigator.clipboard.writeText).not.toHaveBeenCalled();
    const [title, options] = vi.mocked(toast.success).mock.calls[0] as unknown as [
      string,
      { action: { onClick: () => void } },
    ];
    expect(title).toBe("A link for \u201ca.pdf\u201d was created");
    act(() => options.action.onClick());
    expect(push).toHaveBeenCalledWith("/shares?highlight=file%3Atok");
  });

  it("is still gone when the same file is opened again", async () => {
    const { flow, store, settle } = startSlowShare();
    act(() => flow().close());
    act(() => store.set(shareModalFileAtom, target("a.pdf")));
    await act(async () => settle.resolve(LINK));
    expect(flow().state.kind).toBe("choosing");
    expect(navigator.clipboard.writeText).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledTimes(1);
  });

  it("does not show its late link to a Finder share that took the dialog over", async () => {
    const { flow, store, settle } = startSlowShare();
    act(() => store.set(finderShareAtom, FINDER("req-1", "b.txt")));
    await act(async () => settle.resolve(LINK));
    expect(flow().state.kind).toBe("choosing");
    expect(navigator.clipboard.writeText).not.toHaveBeenCalled();
  });

  it("keeps its failure and its progress off the next item's dialog", async () => {
    const { flow, store, settle } = startSlowShare();
    const onProgress = shares.createShare.mock.calls[0][3] as (p: unknown) => void;
    act(() => flow().close());
    act(() => store.set(shareModalFileAtom, target("b.pdf")));
    shares.createShare.mockImplementationOnce(() => new Promise(() => undefined));
    act(() => flow().onConfirmChoice(CHOICE, null));
    act(() => onProgress({ phase: "uploading", bytesDone: 1, bytesTotal: 2 }));
    expect(flow().state).toEqual({ kind: "running" });

    // A full plan must not close the next item's dialog either.
    await act(async () =>
      settle.reject({ kind: "NotReady", subkind: "STORAGE_LIMIT_REACHED", message: "full" }),
    );
    expect(flow().open).toBe(true);
    expect(flow().state.kind).toBe("running");
    expect(store.get(insufficientCreditsDialogOpenAtom)).toBe(false);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("says so when a Finder share that was cancelled had already made its link", async () => {
    let resolve!: (v: unknown) => void;
    shares.confirmFinderShare.mockImplementationOnce(() => new Promise((r) => { resolve = r; }));
    const { flow, store } = setup(null);
    act(() => store.set(finderShareAtom, FINDER("req-1", "movie.mov")));
    act(() => flow().onConfirmChoice(CHOICE, null));
    act(() => flow().close());
    await act(async () => resolve(LINK));
    expect(navigator.clipboard.writeText).not.toHaveBeenCalled();
    expect(vi.mocked(toast.success).mock.calls[0][0]).toBe("A link for \u201cmovie.mov\u201d was created");
  });
});

// The dialog is open on one share at a time, and the newest request wins.
describe("one share owns the dialog", () => {
  type Flow = () => ReturnType<typeof useShareFlow>;
  type Store = ReturnType<typeof createStore>;
  const inFlight = () => new Promise<never>(() => undefined);
  const A = () => target("a.pdf", { size: 10 });
  const TRIPS = () => FINDER("req-1", "Trips", { isFolder: true, isFolderCopy: true, sizeBytes: 99 });

  /** Everything the dialog draws about the item is Trips, from Finder. */
  function expectTripsForm(flow: Flow) {
    expect(flow().filename).toBe("Trips");
    expect(flow().source).toMatchObject({
      previewSubject: { folderLabel: null, fileName: "Trips", isFolder: true },
      folderKind: "copy",
      sizeBytes: 99,
    });
    expect(flow().state).toEqual({ kind: "choosing" });
    expect(flow().choosing).toBe("form");
    expect(flow().existing).toBeNull();
    expect(flow().onRetry).toBeUndefined();
  }

  /** Everything the dialog draws about the item is a.pdf, from the app. */
  function expectFileForm(flow: Flow) {
    expect(flow().filename).toBe("a.pdf");
    expect(flow().source).toMatchObject({
      previewSubject: { folderLabel: "Drive", fileName: "a.pdf", isFolder: false },
      folderKind: null,
      sizeBytes: 10,
      modifiedSecsAgo: null,
    });
    expect(flow().state).toEqual({ kind: "choosing" });
    expect(flow().choosing).toBe("form");
  }

  it.each<[string, (flow: Flow) => Promise<void> | void]>([
    ["choosing", () => undefined],
    ["showing a link it already has", (flow) => expect(flow().choosing).toBe("existing")],
    [
      "making its link",
      async (flow) => {
        shares.createShare.mockImplementationOnce(inFlight);
        await confirm(flow);
        expect(flow().state.kind).toBe("running");
      },
    ],
    [
      "showing its finished link",
      async (flow) => {
        await confirm(flow);
        expect(flow().state.kind).toBe("done");
      },
    ],
    [
      "showing why it failed",
      async (flow) => {
        shares.createShare.mockRejectedValueOnce(new Error("offline"));
        await confirm(flow);
        expect(flow().state.kind).toBe("error");
      },
    ],
  ])("gives a Finder request the dialog while an in-app share is %s", async (step, arrange) => {
    if (step.startsWith("showing a link")) {
      links.link = { state: "ready", url: "https://x", shareToken: "old", manageRowIds: ["r1"] };
    }
    const { flow, store } = setup(A());
    await arrange(flow);
    const made = shares.createShare.mock.calls.length;

    act(() => store.set(finderShareAtom, TRIPS()));
    expectTripsForm(flow);

    await confirm(flow);
    expect(shares.confirmFinderShare).toHaveBeenCalledWith("req-1", CHOICE, expect.any(Function));
    expect(shares.createShare).toHaveBeenCalledTimes(made);
    expect(flow().filename).toBe("Trips");
    expect(flow().state.kind).toBe("done");

    // Closing it does not bring the replaced item back.
    act(() => flow().close());
    expect(flow().open).toBe(false);
  });

  it("offers no retry when the Finder share that took over fails", async () => {
    const { flow, store } = setup(A());
    act(() => store.set(finderShareAtom, TRIPS()));
    shares.confirmFinderShare.mockRejectedValueOnce(new Error("offline"));
    await confirm(flow);
    expect(flow().state.kind).toBe("error");
    expect(flow().filename).toBe("Trips");
    expect(flow().onRetry).toBeUndefined();
  });

  it.each<[string, (flow: Flow) => Promise<void> | void]>([
    ["waiting for a choice", () => undefined],
    [
      "making its link",
      async (flow) => {
        shares.confirmFinderShare.mockImplementationOnce(inFlight);
        await confirm(flow);
        expect(flow().state.kind).toBe("running");
      },
    ],
    [
      "showing its finished link",
      async (flow) => {
        await confirm(flow);
        expect(flow().state.kind).toBe("done");
      },
    ],
    [
      "showing why it failed",
      async (flow) => {
        shares.confirmFinderShare.mockRejectedValueOnce(new Error("offline"));
        await confirm(flow);
        expect(flow().state.kind).toBe("error");
      },
    ],
  ])("gives an in-app share the dialog while a Finder request is %s, and releases it", async (step, arrange) => {
    const { flow, store } = setup(null);
    act(() => store.set(finderShareAtom, TRIPS()));
    await arrange(flow);
    const confirmed = shares.confirmFinderShare.mock.calls.length;

    act(() => store.set(shareModalFileAtom, A()));
    expectFileForm(flow);
    expect(shares.cancelFinderShare).toHaveBeenCalledTimes(1);
    expect(shares.cancelFinderShare).toHaveBeenCalledWith("req-1");
    // Only a share that was under way has something to say about stopping.
    if (step === "making its link") {
      expect(toast.error).toHaveBeenCalledWith("Sharing \u201cTrips\u201d was stopped to open the new share.");
    } else {
      expect(toast.error).not.toHaveBeenCalled();
    }

    await confirm(flow);
    expect(shares.createShare).toHaveBeenCalledTimes(1);
    expect(shares.confirmFinderShare).toHaveBeenCalledTimes(confirmed);
    expect(flow().state.kind).toBe("done");

    act(() => flow().close());
    expect(flow().open).toBe(false);
    expect(store.get(finderShareAtom)).toBeNull();
    expect(shares.cancelFinderShare).toHaveBeenCalledTimes(1);
  });

  it("leads with the link the in-app item already has after taking over a Finder request", () => {
    links.link = { state: "ready", url: "https://x", shareToken: "old", manageRowIds: ["r1"] };
    const { flow, store } = setup(null);
    act(() => store.set(finderShareAtom, TRIPS()));
    expect(flow().choosing).toBe("form");
    act(() => store.set(shareModalFileAtom, A()));
    expect(flow().choosing).toBe("existing");
    expect(flow().filename).toBe("a.pdf");
  });

  it("releases the older of two Finder requests, and not the newer", () => {
    const { flow, store } = setup(null);
    act(() => store.set(finderShareAtom, TRIPS()));
    act(() => store.set(finderShareAtom, FINDER("req-2", "b.txt")));
    expect(flow().filename).toBe("b.txt");
    expect(shares.cancelFinderShare.mock.calls).toEqual([["req-1"]]);
  });

  it("keeps the choice open when the same Finder request learns its size", () => {
    const { flow, store } = setup(null);
    act(() => store.set(finderShareAtom, FINDER("req-1", "Trips", { isFolder: true, sizePending: true })));
    shares.confirmFinderShare.mockImplementationOnce(inFlight);
    act(() => flow().onConfirmChoice(CHOICE, null));
    act(() => store.set(finderShareAtom, TRIPS()));
    expect(flow().state.kind).toBe("running");
    expect(flow().source.sizeBytes).toBe(99);
    expect(shares.cancelFinderShare).not.toHaveBeenCalled();
  });

  it("never shows or copies a Finder share's late link under the in-app item that took over", async () => {
    let resolve!: (v: unknown) => void;
    shares.confirmFinderShare.mockImplementationOnce(() => new Promise((r) => { resolve = r; }));
    const { flow, store } = setup(null);
    act(() => store.set(finderShareAtom, TRIPS()));
    act(() => flow().onConfirmChoice(CHOICE, null));
    act(() => store.set(shareModalFileAtom, A()));
    await act(async () => resolve(LINK));
    expectFileForm(flow);
    expect(navigator.clipboard.writeText).not.toHaveBeenCalled();
    expect(vi.mocked(toast.success).mock.calls[0][0]).toBe("A link for \u201cTrips\u201d was created");
  });

  const openFile = (store: Store) => store.set(shareModalFileAtom, A());
  const openTrips = (store: Store) => store.set(finderShareAtom, TRIPS());
  it.each([
    ["an in-app share", "createShare", openFile, openTrips, "Trips"],
    ["a Finder share", "confirmFinderShare", openTrips, openFile, "a.pdf"],
  ] as const)(
    "keeps the link of %s that lands just as it is replaced off the new item",
    async (_what, command, openFirst, openNext, name) => {
      let resolve!: (v: unknown) => void;
      shares[command].mockImplementationOnce(() => new Promise((r) => { resolve = r; }));
      const { flow, store } = setup(null);
      act(() => openFirst(store));
      act(() => flow().onConfirmChoice(CHOICE, null));
      await act(async () => {
        openNext(store);
        resolve(LINK);
        // The link lands before the dialog draws again, which waits for `act`.
        await new Promise((r) => setTimeout(r, 0));
      });
      expect(flow().filename).toBe(name);
      expect(flow().state).toEqual({ kind: "choosing" });
      expect(navigator.clipboard.writeText).not.toHaveBeenCalled();
      // It was made, so it is not also said to have been stopped.
      expect(toast.success).toHaveBeenCalledTimes(1);
      expect(toast.error).not.toHaveBeenCalled();
    },
  );

  it("never draws the new item's name over the replaced item's step", async () => {
    const drawn: string[] = [];
    const store = createStore();
    store.set(shareModalFileAtom, A());
    const { result } = renderHook(
      () => {
        const flow = useShareFlow();
        // Runs once for each render that reached the screen.
        useLayoutEffect(() => void drawn.push(`${flow.filename} ${flow.state.kind}`));
        return flow;
      },
      { wrapper: ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider> },
    );
    await confirm(() => result.current);
    expect(drawn).toContain("a.pdf done");
    act(() => store.set(finderShareAtom, TRIPS()));
    expect(drawn).toContain("Trips choosing");
    expect(drawn).not.toContain("Trips done");
  });
});

describe("revoking the finished link", () => {
  it.each([
    ["a file", {}, "revokeShare", "revokeFolderShare"],
    ["a folder", { isFolder: true }, "revokeFolderShare", "revokeShare"],
  ] as const)("uses the command for %s", async (_what, over, command, other) => {
    const { flow } = setup(target("a", over));
    await confirm(flow);
    await act(async () => flow().onRevoke());
    expect(shares[command]).toHaveBeenCalledWith("tok");
    expect(shares[other]).not.toHaveBeenCalled();
    expect(flow().open).toBe(false);
  });

  it.each([
    ["in a drive", false],
    ["uploaded as a copy", true],
    ["of unknown placement", null],
  ] as const)("uses the folder command for a Finder folder %s", async (_what, isFolderCopy) => {
    const { flow, store } = setup(null);
    act(() => store.set(finderShareAtom, FINDER("req-1", "Trips", { isFolder: true, isFolderCopy })));
    await confirm(flow);
    await act(async () => flow().onRevoke());
    expect(shares.revokeFolderShare).toHaveBeenCalledWith("tok");
    expect(shares.revokeShare).not.toHaveBeenCalled();
  });

  it("does not close another item's dialog that opened meanwhile", async () => {
    let done!: () => void;
    shares.revokeShare.mockImplementationOnce(() => new Promise<void>((r) => { done = r; }));
    const { flow, store } = setup(target("a.pdf"));
    await confirm(flow);
    act(() => void flow().onRevoke());
    act(() => flow().close());
    act(() => store.set(shareModalFileAtom, target("b.pdf")));
    await act(async () => done());
    expect(flow().open).toBe(true);
    expect(flow().filename).toBe("b.pdf");
  });
});

describe("a new session", () => {
  it("starts on the form, never on the last item's link", async () => {
    const { flow, store } = setup(target("a.pdf"));
    await confirm(flow);
    expect(flow().state.kind).toBe("done");
    act(() => flow().close());
    act(() => store.set(shareModalFileAtom, target("a.pdf")));
    expect(flow().state.kind).toBe("choosing");
    expect(flow().choosing).toBe("form");
  });

  it("releases a Finder request that is closed without a choice, and cannot retry one", () => {
    const { flow, store } = setup(null);
    act(() =>
      store.set(finderShareAtom, {
        kind: "choosing",
        id: "req-1",
        name: "Trips",
        isFolder: true,
        isFolderCopy: true,
        sizeBytes: null,
        sizePending: true,
        refusal: null,
        modifiedSecsAgo: null,
      } as never),
    );
    expect(flow().choosing).toBe("form");
    expect(flow().source.folderKind).toBe("copy");
    expect(flow().onRetry).toBeUndefined();
    act(() => flow().close());
    expect(shares.cancelFinderShare).toHaveBeenCalledWith("req-1");
    expect(flow().open).toBe(false);
  });

  it("closes on the way to the plans page", () => {
    const { flow } = setup(target("a.pdf"));
    act(() => flow().upgrade());
    expect(flow().open).toBe(false);
    expect(push).toHaveBeenCalledWith(BILLING_ROUTE);
  });
});
