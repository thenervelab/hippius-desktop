// The share dialog's state machine on its own: what is shown before a link is
// made, which command makes it, and what a new session forgets. The dialog's
// rendering of it is covered by ShareFileModal.test.
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { createStore, Provider } from "jotai";

const shares = vi.hoisted(() => ({
  createShare: vi.fn(),
  createFolderShare: vi.fn(),
  createRemoteShare: vi.fn(),
  confirmFinderShare: vi.fn(),
  cancelFinderShare: vi.fn(),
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
