import { useRef } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { getDefaultStore } from "jotai";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import { navReclickAtom } from "@/app/components/sidebar/sideBarAtoms";
import { useDriveNavigation } from "../useDriveNavigation";
import type { DriveListing } from "../useDriveListing";
import type { DriveRouteState } from "../useDriveRouteState";
import type { DriveSetup } from "../useDriveSetup";
import type { HighlightRequest } from "../../highlightEntry";

const PINNED = { label: "Work", remote: false, folder: "Captures" };
const ROUTE = { basePath: "/captures", pinned: PINNED };
const PATHS = { Work: "/Users/alex/Work" };
const LABELS = ["Work"];
const LISTING = { allData: [], isLoading: true } as unknown as DriveListing;
const SETUP = { setShowPrivateStartSyncingSelector: () => {} } as unknown as DriveSetup;
const getParam = () => "";
const noop = () => {};

/** The Captures page, rooted at a folder of the "Work" drive. */
function useCapturesPage(url: Record<string, unknown>) {
  const refs = useRefs();
  return useDriveNavigation({
    syncFolderLabels: LABELS,
    listing: LISTING,
    setup: SETUP,
    route: {
      driveRoute: ROUTE,
      basePath: ROUTE.basePath,
      pinned: PINNED,
      parent: undefined,
      activeSyncFolderLabel: "Work",
      setActiveSyncFolderLabel: noop,
      setActiveRemoteLabel: noop,
      isOnLocalView: false,
      setIsOnLocalView: noop,
      setHighlightRequest: noop,
      setSharedDriveNames: noop,
      drivePathsByLabel: PATHS,
      getParam,
      isNested: false,
      isRemoteRoot: false,
      highlightRequest: null,
      ...refs,
      ...url,
    } as unknown as DriveRouteState,
  });
}

function useRefs() {
  return { pendingActiveLabelRef: useRef<string | null>(null), pendingSubfolderRef: useRef(null) };
}

const lastFolder = () => {
  const href = router.replace.mock.lastCall?.[0] as string;
  return new URL(href, "app://x").searchParams.get("subFolderPath");
};

beforeEach(() => {
  router.push.mockReset();
  router.replace.mockReset();
});

describe("Show in folder on a Captures page kept in a folder of another drive", () => {
  const REQUEST = { urlOpenLabel: "Work", urlOpenRemote: false, urlOpenSubfolder: "Week 1", urlOpenFile: "a.png" };
  const HIGHLIGHT: HighlightRequest = { label: "Work", folder: "Captures/Week 1", name: "a.png", until: 1 };

  it("stays on its way to the subfolder while the new URL has not landed", () => {
    const { rerender } = renderHook(useCapturesPage, { initialProps: { ...REQUEST } as Record<string, unknown> });
    expect(lastFolder()).toBe("Captures/Week 1");
    // The request is state, so the page renders again before the URL moves.
    rerender({ ...REQUEST, highlightRequest: HIGHLIGHT });
    expect(lastFolder()).toBe("Captures/Week 1");
  });

  it("goes back to its own folder from above it once the subfolder has been on screen", () => {
    const { rerender } = renderHook(useCapturesPage, { initialProps: { ...REQUEST } as Record<string, unknown> });
    rerender({ isNested: true, urlSubFolderPath: "Captures/Week 1", highlightRequest: HIGHLIGHT });
    router.replace.mockClear();
    rerender({ isNested: false, urlSubFolderPath: "", highlightRequest: null });
    expect(lastFolder()).toBe("Captures");
  });
});

describe("a drive opened from Shared, after a click on Shared in the sidebar", () => {
  const SHARED = { basePath: "/shared-drives", pinned: null, parent: { href: "/shared-drives", label: "Shared" } };
  const url = { driveRoute: SHARED, basePath: SHARED.basePath, pinned: null, parent: SHARED.parent };

  it("stays open, and closes on the next click", () => {
    const store = getDefaultStore();
    store.set(navReclickAtom, { href: "/shared-drives", nonce: 3 });
    renderHook(useCapturesPage, { initialProps: url as Record<string, unknown> });
    expect(router.push).not.toHaveBeenCalled();
    act(() => store.set(navReclickAtom, { href: "/shared-drives", nonce: 4 }));
    expect(router.push).toHaveBeenCalledWith("/shared-drives");
    store.set(navReclickAtom, null);
  });
});
