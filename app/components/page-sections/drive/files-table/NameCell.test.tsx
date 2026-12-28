// Renders `NameCell` across the sync-status states that map to a visible
// badge (`uploading`, `pending`, `downloading`, `failed`, `synced`) and pins:
//
// 1. Only the badge for the active state is in the DOM.
// 2. The `failed` badge is the settled red text pill from the Figma table
//    spec, distinct from the in-flight progress circle. This is the visual
//    seam the 402 fix relies on: a row stuck on `failed` must not keep
//    masquerading as `uploading` (the pre-fix bug).
// 3. `failed` reports an accessible `aria-label="Upload failed"` for AT.
// 4. A row that loads as already `synced` shows no badge — only fresh
//    transitions through the live snapshot light up the synced pill, and
//    the pill auto-hides after `syncedBadgeMs`.
//
// We don't exercise the row enricher here — that's covered by integration
// tests against `files-table/index.tsx`. This file pins the badge contract
// the enricher and the live snapshot subscription depend on.

import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

import NameCell from "./NameCell";
import { DriveRouteContext, type DriveRoute } from "@/components/page-sections/drive/driveRoute";
import { CAPTURES_ROUTE } from "@/app/lib/routes";
import type { FileFailureRecord } from "@/app/lib/types/fileFailure";

// `next/link` reaches for the router context; replacing it with a plain
// `<a>` keeps the icon rendering pure and avoids dragging the App Router
// shim into a leaf-component test.
vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    ...rest
  }: {
    children: React.ReactNode;
    href: string | { pathname: string };
  } & Record<string, unknown>) => (
    <a href={typeof href === "string" ? href : href.pathname} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

// `useUrlParams` reads from `useSearchParams`/`usePathname` — both unavailable
// in jsdom without a Next Router. The cell only uses the parameter values
// for folder navigation, which is orthogonal to the badge assertion.
// `urlParams` lets a test set what the URL carries (e.g. `subFolderPath`).
const urlParams: Record<string, string> = {};
vi.mock("@/app/utils/hooks/useUrlParams", () => ({
  useUrlParams: () => ({
    getParam: (key: string, fallback: string) => urlParams[key] ?? fallback,
  }),
}));

// `SharedLinkBadge` does its own atom + Tauri-IPC dance. The badge under
// test sits next to it but doesn't depend on it; stubbing keeps the test
// hermetic.
// Both record the path they were handed, so a test can check the row looks
// its links up by its drive-relative path.
const linkLookups: Array<[string, unknown]> = [];
vi.mock("@/components/page-sections/drive/SharedLinkBadge", () => ({
  default: (props: { actualName?: string }) => {
    linkLookups.push(["badge", props.actualName]);
    return null;
  },
}));
vi.mock("@/components/page-sections/drive/CaptureInsightsButton", () => ({
  default: (props: { actualName?: string }) => {
    linkLookups.push(["insights", props.actualName]);
    return null;
  },
}));

// Asks the server who the folder is shared with; not what these tests are about.
vi.mock("@/components/page-sections/drive/FolderSharingMark", () => ({ default: () => null }));

// The file-status badge subscribes to the sync snapshot. The hook's only
// job here is to merge the live snapshot status with the static prop —
// returning an empty result mirrors a row that isn't in the live cycle,
// so the badge falls through to the `syncStatus` prop under test.
vi.mock("@/app/lib/hooks/useFileLiveProgress", () => ({
  useFileLiveProgress: () => ({ status: null, progressPercent: null }),
}));

// The failed badge now reads the persisted failure (via TanStack Query) and a
// retry mutation. Stub both so the badge-contract test stays hermetic (no
// QueryClient needed) — the failure→message mapping is covered by its own unit
// test, and the persist/retry path by the Rust tests.
// `failureOverride` lets a test drive the COMPOSED badge — tooltip, role and
// aria-label are assembled in NameCell from the failure record, so stubbing
// the hook to `null` for every test leaves that composition untested. That is
// how the retry affordance came to be offered on a kind that cannot be
// retried.
let failureOverride: FileFailureRecord | null = null;
function makeFailure(kind: FileFailureRecord["kind"]): FileFailureRecord {
  return {
    label: "drive",
    relativePath: "a/b.txt",
    fileName: "b.txt",
    kind,
    message: null,
    httpStatus: null,
    balanceCents: null,
    requiredCents: null,
    failureCount: 1,
    lastFailedAt: 0,
  };
}
const retryMutate = vi.fn();
// Records what the badge asked for, so the lookup key is pinned too.
const failureLookups: Array<[string | undefined, string | undefined]> = [];
vi.mock("@/app/lib/hooks/useFileFailure", () => ({
  useFileFailure: (label: string | undefined, relativePath: string | undefined) => {
    failureLookups.push([label, relativePath]);
    return failureOverride;
  },
  useRetryFailure: () => ({ retryFile: { mutate: retryMutate, isPending: false } }),
}));

// Stub the file-type icon to a no-op so we don't pull in the full
// `getFileIcon` table — the row's leading icon isn't what we're asserting.
vi.mock("@/lib/utils/fileTypeUtils", () => ({
  getFileIcon: () => ({
    icon: ({ className }: { className?: string }) => (
      <span data-testid="file-icon" className={className} />
    ),
    color: "text-grey-50",
  }),
}));

// `MiddleTruncatedName` renders the suffix slot (where the sync-status
// badge lives) inside a span. We pass the suffix through unchanged so the
// badge is reachable via testing-library queries.
vi.mock("@/components/ui/MiddleTruncatedName", () => ({
  default: ({
    name,
    suffix,
    action,
  }: {
    name: string;
    suffix?: React.ReactNode;
    action?: { href?: string; onClick: (event: React.MouseEvent) => void };
  }) => (
    <span>
      {action?.href ? (
        <a href={action.href} onClick={action.onClick}>
          {name}
        </a>
      ) : action ? (
        <button type="button" onClick={action.onClick}>
          {name}
        </button>
      ) : (
        <span>{name}</span>
      )}
      {suffix}
    </span>
  ),
}));

const baseProps = {
  rawName: "photo.jpg",
  actualName: "photo.jpg",
  arionHash: "0xdeadbeef",
  isAssigned: true,
  isFolder: false,
};

describe("NameCell sync-status badge", () => {
  it("offers retry on an ordinary failure", () => {
    // The control for the test below: the affordance is real and must stay
    // real for every kind a retry can actually fix.
    failureOverride = makeFailure("serverError");
    render(<NameCell {...baseProps} syncStatus="failed" />);
    const badge = screen.getByTestId("sync-status-failed");
    expect(badge).toHaveAttribute("role", "button");
    expect(badge).toHaveAttribute("aria-label", "Upload failed — click to retry");
    failureOverride = null;
  });

  it("never offers retry on a file hcfs has quarantined", () => {
    // hcfs stops fetching an undecryptable file after two attempts on the
    // same revision, and `sp_retry_file` cannot reach that quarantine — the
    // badge would clear, the next cycle would skip the file, and the
    // re-emitted failure would bring it straight back. Offering the button
    // also contradicts the very copy the same tooltip is showing.
    failureOverride = makeFailure("undecryptable");
    render(<NameCell {...baseProps} syncStatus="failed" />);
    const badge = screen.getByTestId("sync-status-failed");

    expect(badge).toHaveAttribute("aria-label", "Upload failed");
    expect(badge).not.toHaveAttribute("role", "button");
    expect(badge.className).not.toContain("cursor-pointer");

    badge.click();
    expect(retryMutate).not.toHaveBeenCalled();
    failureOverride = null;
  });

  it("never offers retry on a file hcfs refused", () => {
    // A refusal is reported once per revision and only the user can fix it
    // (rename, unlock, free space). A retry would clear the reason while the
    // next cycle refuses the file again without saying so.
    failureOverride = makeFailure("refused");
    render(<NameCell {...baseProps} syncStatus="failed" />);
    const badge = screen.getByTestId("sync-status-failed");

    expect(badge).not.toHaveAttribute("role", "button");
    badge.click();
    expect(retryMutate).not.toHaveBeenCalled();
    failureOverride = null;
  });

  it("renders the red 'Failed' pill with the 'Upload failed' label when syncStatus is 'failed'", () => {
    render(<NameCell {...baseProps} syncStatus="failed" />);

    const failedBadge = screen.getByTestId("sync-status-failed");
    expect(failedBadge).toBeInTheDocument();
    expect(failedBadge).toHaveAttribute("aria-label", "Upload failed");
    // The pulse is reserved for in-flight states; a settled failure must be
    // visually static so users can tell it isn't recovering on its own.
    expect(failedBadge).not.toHaveClass("animate-pulse");
    expect(failedBadge).toHaveTextContent("Failed");
  });

  // Each non-failed state pins BOTH halves: failed badge absent AND the
  // expected badge for that state present. Without the positive assertion a
  // future refactor that made `FileStatusBadge` return `null` unconditionally
  // would let all four negative tests pass while regressing the entire row.
  it("routes 'uploading' to the uploading badge, not the failed badge", () => {
    render(<NameCell {...baseProps} syncStatus="uploading" />);

    expect(screen.queryByTestId("sync-status-failed")).not.toBeInTheDocument();
    expect(screen.getByTestId("sync-status-uploading")).toBeInTheDocument();
  });

  it("routes 'downloading' to the downloading badge, not the failed badge", () => {
    render(<NameCell {...baseProps} syncStatus="downloading" />);

    expect(screen.queryByTestId("sync-status-failed")).not.toBeInTheDocument();
    expect(screen.getByTestId("sync-status-downloading")).toBeInTheDocument();
  });

  it("renders the yellow 'Pending' text pill when syncStatus is 'pending'", () => {
    render(<NameCell {...baseProps} syncStatus="pending" />);

    expect(screen.queryByTestId("sync-status-failed")).not.toBeInTheDocument();
    const pending = screen.getByTestId("sync-status-pending");
    expect(pending).toBeInTheDocument();
    expect(pending).toHaveTextContent("Pending");
  });

  // `synced` loaded statically (no live transition through the snapshot)
  // means the row has been quietly synced for a while — flashing the
  // celebratory pill on every page mount would create constant noise on
  // already-synced drives. The badge only lights up for fresh transitions.
  it("renders no sync-status badge for a statically-synced row", () => {
    render(<NameCell {...baseProps} syncStatus="synced" />);

    expect(screen.queryByTestId(/^sync-status-/)).not.toBeInTheDocument();
  });

  it("renders the Excluded pill when syncStatus is excluded", () => {
    render(<NameCell {...baseProps} syncStatus="excluded" />);

    const badge = screen.getByTestId("sync-status-excluded");
    expect(badge).toHaveTextContent("Excluded");
  });

  it("renders the Hidden pill when syncStatus is 'hidden'", () => {
    render(<NameCell {...baseProps} syncStatus="hidden" />);

    const badge = screen.getByTestId("sync-status-hidden");
    expect(badge).toHaveTextContent("Hidden");
  });

  it("renders no sync-status badge when syncStatus is undefined", () => {
    // Most `FormattedUserFile` rows arrive without a `syncStatus` set; the
    // badge must stay silent in that case so non-synced legacy rows don't
    // sprout a stray pill.
    render(<NameCell {...baseProps} syncStatus={undefined} />);

    expect(screen.queryByTestId(/^sync-status-/)).not.toBeInTheDocument();
  });
});

// The name and its icon open the file; the rest of the row is for picking it.
describe("NameCell's name", () => {
  it("opens the file on one click, and leaves a click with a key held to the row", () => {
    const onOpen = vi.fn();
    const row = vi.fn();
    render(
      <div onClick={row}>
        <NameCell {...baseProps} onOpen={onOpen} />
      </div>,
    );
    const name = screen.getByRole("button", { name: "photo.jpg" });
    fireEvent.click(name, { metaKey: true });
    fireEvent.click(name, { shiftKey: true });
    expect(onOpen).not.toHaveBeenCalled();
    expect(row).toHaveBeenCalledTimes(2);
    fireEvent.click(name);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(row).toHaveBeenCalledTimes(2);
  });

  it("is plain text where there is nothing to open the file in", () => {
    render(<NameCell {...baseProps} rawName="bundle.zip" actualName="bundle.zip" />);
    expect(screen.queryByRole("button", { name: "bundle.zip" })).toBeNull();
    expect(screen.getByText("bundle.zip")).toBeInTheDocument();
  });

  it("is a link for a folder, to where it opens", () => {
    render(<NameCell {...baseProps} rawName="Trips" actualName="Trips" isFolder />);
    expect(screen.getByRole("link", { name: "Trips" }).getAttribute("href")).toMatch(/folderName=Trips/);
  });
});

// The badge must look a failure up by the file's drive-relative path, exactly
// as the row menu does. By basename, two same-named files in different
// folders both showed the first one's failure.
describe("NameCell failure lookup", () => {
  it("asks for the file's full path inside an expanded folder", () => {
    failureLookups.length = 0;
    render(
      <NameCell
        {...baseProps}
        rawName="notes.txt"
        actualName="notes.txt"
        label="drive"
        parentSubFolderPath="Work"
        syncStatus="failed"
      />,
    );
    expect(failureLookups.at(-1)).toEqual(["drive", "Work/notes.txt"]);
  });

  it("trims the URL's folder path like the row menu does", () => {
    failureLookups.length = 0;
    urlParams.subFolderPath = "/Work/";
    try {
      render(
        <NameCell
          {...baseProps}
          rawName="notes.txt"
          actualName="notes.txt"
          label="drive"
          syncStatus="failed"
        />,
      );
    } finally {
      delete urlParams.subFolderPath;
    }
    expect(failureLookups.at(-1)).toEqual(["drive", "Work/notes.txt"]);
  });

  // The recent view's rows carry the full drive-relative path as their
  // actual name (Rust's get_recent_files sets it from the activity's
  // relative path) and no folder, so the path is used as it is.
  it("uses a recent row's full path as it is", () => {
    failureLookups.length = 0;
    render(
      <NameCell
        {...baseProps}
        rawName="notes.txt"
        actualName="Trips/2024/notes.txt"
        label="drive"
        syncStatus="failed"
      />,
    );
    expect(failureLookups.at(-1)).toEqual(["drive", "Trips/2024/notes.txt"]);
  });

  // A row inside a folder carries only its own name; its link badge and
  // Insights button must look its links up by the drive-relative path, as
  // its menu does, or a capture in a subfolder reads "No link yet".
  it("hands the link badge and the Insights button the row's drive-relative path", () => {
    linkLookups.length = 0;
    render(
      <NameCell
        {...baseProps}
        rawName="Screenshot 2026-10-28 at 16.10.31.png"
        actualName="Screenshot 2026-10-28 at 16.10.31.png"
        label="Hippius Captures"
        parentSubFolderPath="2026-10"
        syncStatus="synced"
      />,
    );
    expect(linkLookups).toContainEqual(["badge", "2026-10/Screenshot 2026-10-28 at 16.10.31.png"]);
    // Off Captures there is no Insights icon at the row's end.
    expect(linkLookups.some(([kind]) => kind === "insights")).toBe(false);
  });

  // On Captures the link and its Insights are two icons in one group at the
  // cell's end, so the link is not drawn after the name as well.
  it("draws a capture's link and Insights together at the row's end on Captures", () => {
    linkLookups.length = 0;
    render(
      <DriveRouteContext.Provider value={{ basePath: CAPTURES_ROUTE, pinned: null } as unknown as DriveRoute}>
        <NameCell
          {...baseProps}
          rawName="Screenshot 2026-10-28 at 16.10.31.png"
          actualName="Screenshot 2026-10-28 at 16.10.31.png"
          label="Hippius Captures"
          parentSubFolderPath="2026-10"
          syncStatus="synced"
        />
      </DriveRouteContext.Provider>,
    );
    const group = screen.getByTestId("capture-link-actions");
    expect(screen.getByTestId("name-cell-trailing")).toContainElement(group);
    // One badge per render, from the group only: none after the name.
    const path = "2026-10/Screenshot 2026-10-28 at 16.10.31.png";
    const badges = linkLookups.filter(([kind]) => kind === "badge");
    const insights = linkLookups.filter(([kind]) => kind === "insights");
    expect(badges.length).toBeGreaterThan(0);
    expect(badges.length).toBe(insights.length);
    expect([...badges, ...insights].every(([, p]) => p === path)).toBe(true);
  });
});
