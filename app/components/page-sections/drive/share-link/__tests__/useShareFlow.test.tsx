// The share dialog's state machine on its own: what is shown before a link is
// made, which command makes it, and what a new session forgets. The dialog's
// rendering of it is covered by ShareFileModal.test.
import type { ReactNode } from "react";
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
