import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";
import SyncStatusDialog from "../SyncStatusDialog";
import {
  makeFileProgress,
  makeSnapshot,
} from "@/lib/test-utils/syncSnapshotFactory";
import { EMPTY_SNAPSHOT } from "@/lib/types/syncSnapshot";
import { syncEngineHealthAtom } from "@/lib/store/syncAtoms";
import { OPEN_DRIVE_FOLDER_EVENT, type OpenDriveFolderDetail } from "@/app/lib/drive/openDriveFolder";
import { driveStatusesAtom } from "@/app/lib/global-atoms/unpinAtoms";
import { captureSupportedAtom, captureSupportKnownAtom } from "@/app/lib/capture/captureFlow";

// Mock Tauri APIs (not available in test environment)
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(() => Promise.resolve(() => {})),
}));

vi.mock("@/components/ui/icons", () => ({
  Close: ({ className }: { className?: string }) => (
    <span data-testid="icon-close" className={className} />
  ),
  TickCircle: ({ className }: { className?: string }) => (
    <span data-testid="icon-tick" className={className} />
  ),
  Refresh: ({ className }: { className?: string }) => (
    <span data-testid="icon-refresh" className={className} />
  ),
  InfoCircle: ({ className }: { className?: string }) => (
    <span data-testid="icon-info" className={className} />
  ),
}));
vi.mock("@/components/ui/info-tooltip", () => ({
  default: ({ children }: { children?: React.ReactNode }) => (
    <span data-testid="info-tooltip">{children}</span>
  ),
}));
vi.mock("@/components/ui/CustomTooltip2", () => ({
  default: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));

vi.mock("@/components/ui/MiddleTruncatedName", () => ({
  default: ({ name, className, suffix }: { name: string; className?: string; suffix?: React.ReactNode }) => (
    <span data-testid="middle-truncated-name" className={className} title={name}>{name}{suffix}</span>
  ),
}));

// Mock fileTypeUtils to avoid deep icon imports
const StubIcon = ({ className }: { className?: string }) => (
  <span data-testid="file-icon" className={className} />
);
vi.mock("../../lib/utils/fileTypeUtils", () => ({
  getFileIcon: () => ({ icon: StubIcon, color: "text-grey-50" }),
  DEFAULT_FILE_FORMAT: "document",
  DIRECTORY_SUFFIX: ".ec_metadata",
  isDirectory: () => false,
  formatDisplayName: (name: string) => name,
}));

function renderWithJotai(
  ui: React.ReactElement,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Jotai atoms are generic, type erasure needed for test helper
  atomValues?: Array<[any, any]>,
) {
  const store = createStore();
  store.set(syncEngineHealthAtom, {
    status: "connected",
    last_check_time: Date.now(),
    last_successful_check: Date.now(),
    consecutive_failures: 0,
    server_version: null,
    error_message: null,
  });
  if (atomValues) {
    for (const [atom, value] of atomValues) {
      store.set(atom, value);
    }
  }
  return render(<Provider store={store}>{ui}</Provider>);
}

describe("SyncStatusDialog", () => {
  it("opens the folder a queued file lives in, from its row", async () => {
    const files = [
      makeFileProgress("Recording.mp4", {
        label: "Work",
        path: "Captures/2026/Recording.mp4",
        status: "inProgress",
        progressPercent: 30,
        totalBytes: 1000,
      }),
    ];
    const opened: string[] = [];
    const onOpen = (e: Event) => opened.push((e as CustomEvent<OpenDriveFolderDetail>).detail.url);
    window.addEventListener(OPEN_DRIVE_FOLDER_EVENT, onOpen);
    try {
      renderWithJotai(<SyncStatusDialog snapshot={makeSnapshot(files)} open={true} />);
      fireEvent.click(screen.getByTestId("sync-status-toggle"));
      fireEvent.click(screen.getByRole("button", { name: "Show Recording.mp4 in its folder" }));
      await waitFor(() => expect(opened).toHaveLength(1));
    } finally {
      window.removeEventListener(OPEN_DRIVE_FOLDER_EVENT, onOpen);
    }
    const params = new URLSearchParams(opened[0].split("?")[1]);
    expect(params.get("openLabel")).toBe("Work");
    // The whole path to the file's folder, not just the first level.
    expect(params.get("openSubfolder")).toBe("Captures/2026");
    // And the file itself, so the folder opens with its row pointed out.
    expect(params.get("openFile")).toBe("Recording.mp4");
    // No drive status here means the drive is not synced on this machine.
    expect(params.get("openRemote")).toBe("1");
  });

  // A capture backed up to the captures drive is a drive of its own, not a
  // folder of My Drive: its row opens the Captures page with it pointed out.
  it("opens a capture on the Captures page, asking Rust which drive that is", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd: string) =>
      cmd === "capture_drive_status"
        ? { state: "ready", label: "hippius-recordingss", name: "hippius-recordingss", folder: "", remote: true }
        : undefined,
    );
    const files = [
      makeFileProgress("Recording 2026-11-27 at 16.13.34.mp4", {
        label: "hippius-recordingss",
        path: "Recording 2026-11-27 at 16.13.34.mp4",
        status: "completed",
        progressPercent: 100,
        note: "Backed up to Drive",
      }),
    ];
    const opened: string[] = [];
    const onOpen = (e: Event) => opened.push((e as CustomEvent<OpenDriveFolderDetail>).detail.url);
    window.addEventListener(OPEN_DRIVE_FOLDER_EVENT, onOpen);
    try {
      renderWithJotai(<SyncStatusDialog snapshot={makeSnapshot(files)} open={true} />, [
        [captureSupportKnownAtom, true],
        [captureSupportedAtom, true],
        // Paused here: the Drive page would list its empty folder on disk.
        [driveStatusesAtom, new Map([["hippius-recordingss", { folderName: "hippius-recordingss", path: "/Users/u/Documents/hippius-recordingss", status: { kind: "paused" } }]])],
      ]);
      fireEvent.click(screen.getByTestId("sync-status-toggle"));
      fireEvent.click(screen.getByRole("button", { name: "Show Recording 2026-11-27 at 16.13.34.mp4 in its folder" }));
      await waitFor(() => expect(opened).toHaveLength(1));
    } finally {
      window.removeEventListener(OPEN_DRIVE_FOLDER_EVENT, onOpen);
      vi.mocked(invoke).mockReset();
    }
    const [path, query] = opened[0].split("?");
    expect(path).toBe("/captures");
    const params = new URLSearchParams(query);
    expect(params.get("openLabel")).toBe("hippius-recordingss");
    expect(params.get("openRemote")).toBe("1");
    expect(params.get("openSubfolder")).toBeNull();
    expect(params.get("openFile")).toBe("Recording 2026-11-27 at 16.13.34.mp4");
  });

  // Captures kept in a folder inside another drive: still the Captures page
  // (rooted at that folder), never Drive > that drive.
  it("opens a capture kept in a folder of another drive on the Captures page", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd: string) =>
      cmd === "capture_drive_status"
        ? { state: "ready", label: "Documents", name: "Documents", folder: "hippius-captures", remote: false }
        : undefined,
    );
    const files = [
      makeFileProgress("Screenshot.png", {
        label: "Documents",
        path: "hippius-captures/Screenshot.png",
        status: "completed",
        progressPercent: 100,
      }),
    ];
    const opened: string[] = [];
    const onOpen = (e: Event) => opened.push((e as CustomEvent<OpenDriveFolderDetail>).detail.url);
    window.addEventListener(OPEN_DRIVE_FOLDER_EVENT, onOpen);
    try {
      renderWithJotai(<SyncStatusDialog snapshot={makeSnapshot(files)} open={true} />, [
        [captureSupportKnownAtom, true],
        [captureSupportedAtom, true],
        [driveStatusesAtom, new Map([["Documents", { folderName: "Documents", path: "/Users/u/Documents", status: { kind: "active" } }]])],
      ]);
      fireEvent.click(screen.getByTestId("sync-status-toggle"));
      fireEvent.click(screen.getByRole("button", { name: "Show Screenshot.png in its folder" }));
      await waitFor(() => expect(opened).toHaveLength(1));
    } finally {
      window.removeEventListener(OPEN_DRIVE_FOLDER_EVENT, onOpen);
      vi.mocked(invoke).mockReset();
    }
    const [path, query] = opened[0].split("?");
    expect(path).toBe("/captures");
    const params = new URLSearchParams(query);
    expect(params.get("openLabel")).toBe("Documents");
    expect(params.get("openRemote")).toBeNull();
    // Relative to the Captures page's root, the captures folder.
    expect(params.get("openSubfolder")).toBeNull();
    expect(params.get("openFile")).toBe("Screenshot.png");
  });

  it("opens Drive when Rust cannot say where captures go", async () => {
    vi.mocked(invoke).mockRejectedValue(new Error("offline"));
    const files = [makeFileProgress("a.txt", { label: "Work", path: "Docs/a.txt", status: "completed", progressPercent: 100 })];
    const opened: string[] = [];
    const onOpen = (e: Event) => opened.push((e as CustomEvent<OpenDriveFolderDetail>).detail.url);
    window.addEventListener(OPEN_DRIVE_FOLDER_EVENT, onOpen);
    try {
      renderWithJotai(<SyncStatusDialog snapshot={makeSnapshot(files)} open={true} />, [
        [captureSupportKnownAtom, true],
        [captureSupportedAtom, true],
      ]);
      fireEvent.click(screen.getByTestId("sync-status-toggle"));
      fireEvent.click(screen.getByRole("button", { name: "Show a.txt in its folder" }));
      await waitFor(() => expect(opened).toHaveLength(1));
    } finally {
      window.removeEventListener(OPEN_DRIVE_FOLDER_EVENT, onOpen);
      vi.mocked(invoke).mockReset();
    }
    expect(opened[0].startsWith("/files?")).toBe(true);
  });

  it("offers no Show in folder on a deleted file's row", () => {
    const files = [makeFileProgress("gone.txt", { label: "Work", path: "gone.txt", action: "remote_delete", status: "completed", progressPercent: 100 })];
    renderWithJotai(<SyncStatusDialog snapshot={makeSnapshot(files)} open={true} />);
    fireEvent.click(screen.getByTestId("sync-status-toggle"));
    expect(screen.queryByRole("button", { name: /in its folder/ })).not.toBeInTheDocument();
  });

  it("renders nothing when snapshot is empty and not active", () => {
    const { container } = renderWithJotai(
      <SyncStatusDialog
        snapshot={EMPTY_SNAPSHOT}
        open={true}
      />,
    );
    expect(container.innerHTML).toBe("");
  });

  it("renders file items when expanded", () => {
    const files = [
      makeFileProgress("report.pdf", {
        status: "inProgress",
        progressPercent: 45,
        bytesTransferred: 450,
        totalBytes: 1000,
      }),
      makeFileProgress("photo.jpg", {
        status: "pending",
        totalBytes: 2000,
      }),
      makeFileProgress("notes.txt", {
        status: "completed",
        progressPercent: 100,
        bytesTransferred: 500,
        totalBytes: 500,
      }),
    ];
    const snapshot = makeSnapshot(files);

    renderWithJotai(
      <SyncStatusDialog snapshot={snapshot} open={true} />,
    );

    fireEvent.click(screen.getByTestId("sync-status-toggle"));

    const fileItems = screen.getAllByTestId("file-item");
    expect(fileItems).toHaveLength(3);
  });

  it("shows the failure reason on an error row instead of the byte size", () => {
    const reason = "Insufficient credits — needs $1.00, you have $0.12.";
    const files = [
      makeFileProgress("invoice.pdf", {
        status: "error",
        totalBytes: 2048,
        error: reason,
      }),
    ];
    const snapshot = makeSnapshot(files);

    renderWithJotai(<SyncStatusDialog snapshot={snapshot} open={true} />);

    fireEvent.click(screen.getByTestId("sync-status-toggle"));

    const item = screen.getByTestId("file-item");
    // The Rust-authored reason replaces the size meta; the "Error" pill stays.
    expect(item).toHaveTextContent(reason);
    expect(item).toHaveTextContent("Error");
    // 2048 bytes would render as "2.05 KB" — the reason takes its place.
    expect(item).not.toHaveTextContent("2.05 KB");
  });

  it("says a capture's drive copy is backing up, backed up, or couldn't back up", () => {
    const files = [
      makeFileProgress("Recording 1.mp4", { status: "inProgress", progressPercent: 24, totalBytes: 2048, note: "Backing up to Drive" }),
      makeFileProgress("Recording 2.mp4", { status: "completed", progressPercent: 100, totalBytes: 2048, note: "Backed up to Drive" }),
      makeFileProgress("Recording 3.mp4", {
        status: "error",
        totalBytes: 2048,
        error: "Couldn't back up to Drive",
        note: "Couldn't back up to Drive",
      }),
      makeFileProgress("photo.jpg", { status: "inProgress", progressPercent: 50, totalBytes: 2048 }),
    ];
    renderWithJotai(<SyncStatusDialog snapshot={makeSnapshot(files)} open={true} />);
    fireEvent.click(screen.getByTestId("sync-status-toggle"));

    const row = (name: string) => screen.getAllByTestId("file-item").find((el) => el.textContent?.includes(name))!;
    expect(row("Recording 1.mp4")).toHaveTextContent("Backing up to Drive");
    expect(row("Recording 1.mp4")).toHaveTextContent("24%");
    expect(row("Recording 1.mp4")).not.toHaveTextContent("2.05 KB");
    expect(row("Recording 2.mp4")).toHaveTextContent("Backed up to Drive");
    expect(row("Recording 3.mp4")).toHaveTextContent("Couldn't back up to Drive");
    // Any other upload keeps its size: nothing is relabelled that is not a backup.
    expect(row("photo.jpg")).toHaveTextContent("2.05 KB");
    expect(row("photo.jpg")).not.toHaveTextContent("Backing up");
  });

  it("labels a self-resolving failure 'Retrying', not 'Error'", () => {
    // A file rewritten by a build tool mid-upload fails, then succeeds on the
    // next cycle unattended. Rendering it identically to a hard failure is what
    // made a wall of these read as "sync is broken".
    const reason = "File changed while uploading — will retry.";
    const files = [
      makeFileProgress("6.pack.gz", {
        path: "node_modules/.cache/6.pack.gz",
        status: "error",
        error: reason,
      }),
    ];
    const snapshot = {
      ...makeSnapshot(files),
      transientErrorPaths: ["node_modules/.cache/6.pack.gz"],
    };

    renderWithJotai(<SyncStatusDialog snapshot={snapshot} open={true} />);
    fireEvent.click(screen.getByTestId("sync-status-toggle"));

    const item = screen.getByTestId("file-item");
    expect(item).toHaveTextContent("Retrying");
    expect(item).not.toHaveTextContent("Error");
    expect(item).toHaveTextContent(reason);
  });

  it("still labels an unflagged failure 'Error'", () => {
    // The flag is per-path: a hard failure alongside a retrying one must keep
    // its red "Error", or the amber tone stops meaning anything.
    const files = [
      makeFileProgress("invoice.pdf", {
        path: "docs/invoice.pdf",
        status: "error",
        error: "Server error (500). Please try again.",
      }),
    ];
    const snapshot = {
      ...makeSnapshot(files),
      transientErrorPaths: ["some/other/file.js"],
    };

    renderWithJotai(<SyncStatusDialog snapshot={snapshot} open={true} />);
    fireEvent.click(screen.getByTestId("sync-status-toggle"));

    const item = screen.getByTestId("file-item");
    expect(item).toHaveTextContent("Error");
    expect(item).not.toHaveTextContent("Retrying");
  });

  it("shows percentage in collapsed state", () => {
    const files = [
      makeFileProgress("data.csv", {
        status: "inProgress",
        progressPercent: 60,
        bytesTransferred: 600,
        totalBytes: 1000,
      }),
    ];
    const snapshot = makeSnapshot(files);

    renderWithJotai(
      <SyncStatusDialog snapshot={snapshot} open={true} />,
    );

    expect(screen.getByTestId("overall-progress-label")).toHaveTextContent("60%");
  });

  it("preserves file order from snapshot", () => {
    const files = [
      makeFileProgress("alpha.txt", {
        status: "inProgress",
        progressPercent: 10,
        bytesTransferred: 100,
        totalBytes: 1000,
      }),
      makeFileProgress("beta.txt", {
        status: "pending",
        totalBytes: 500,
      }),
      makeFileProgress("gamma.txt", {
        status: "completed",
        progressPercent: 100,
        bytesTransferred: 200,
        totalBytes: 200,
      }),
    ];
    const snapshot = makeSnapshot(files);

    renderWithJotai(
      <SyncStatusDialog snapshot={snapshot} open={true} />,
    );

    fireEvent.click(screen.getByTestId("sync-status-toggle"));

    const fileItems = screen.getAllByTestId("file-item");
    expect(fileItems[0]).toHaveTextContent("alpha.txt");
    expect(fileItems[1]).toHaveTextContent("beta.txt");
    expect(fileItems[2]).toHaveTextContent("gamma.txt");
  });

  it("adjusts percentage down when new files are added mid-session", () => {
    // Simulate deferred completion: first 4 files complete (100%),
    // then a 5th file is merged into the same session (87%).
    // With deferred completion the session stays active.
    const completedFiles = [
      makeFileProgress("a.txt", { status: "completed", progressPercent: 100, bytesTransferred: 1000, totalBytes: 1000 }),
      makeFileProgress("b.txt", { status: "completed", progressPercent: 100, bytesTransferred: 1000, totalBytes: 1000 }),
      makeFileProgress("c.txt", { status: "completed", progressPercent: 100, bytesTransferred: 1000, totalBytes: 1000 }),
      makeFileProgress("d.txt", { status: "completed", progressPercent: 100, bytesTransferred: 1000, totalBytes: 1000 }),
    ];
    const sessionTime = Date.now();
    // Session stays active due to deferred completion; overallPercent = 100.
    // Rust's fixup_stalled_completion detects all files done and overrides
    // effectiveCompleted=true, so the widget shows "Complete" even though
    // isActive is still true.
    const snapshot1 = makeSnapshot(completedFiles, {
      startedAt: sessionTime,
      isActive: true,
      overallPercent: 100,
      effectiveCompleted: true,
      effectiveInProgress: false,
    });

    const store = createStore();
    store.set(syncEngineHealthAtom, {
      status: "connected",
      last_check_time: Date.now(),
      last_successful_check: Date.now(),
      consecutive_failures: 0,
      server_version: null,
      error_message: null,
    });

    const { rerender } = render(
      <Provider store={store}>
        <SyncStatusDialog snapshot={snapshot1} open={true} />
      </Provider>,
    );

    expect(screen.getByText("Complete")).toBeInTheDocument();

    // Now add a 5th file (deferred completion merged it in)
    const mergedFiles = [
      ...completedFiles,
      makeFileProgress("e.txt", { status: "decrypting", progressPercent: 0, bytesTransferred: 0, totalBytes: 1000 }),
    ];
    // overallPercent = 4000/5000 = 80%
    const snapshot2 = makeSnapshot(mergedFiles, { startedAt: sessionTime });

    rerender(
      <Provider store={store}>
        <SyncStatusDialog snapshot={snapshot2} open={true} />
      </Provider>,
    );

    expect(screen.getByTestId("overall-progress-label")).toHaveTextContent("80%");
  });

  /** Opens the panel and returns its footer, where the bytes, speed and phase are. */
  function openPanel(): HTMLElement {
    fireEvent.click(screen.getByTestId("sync-status-toggle"));
    return screen.getByTestId("sync-status-footer");
  }

  function compactSummaryTexts(container: HTMLElement): string[] {
    return Array.from(container.querySelectorAll("span")).map(
      (element) => element.textContent ?? "",
    );
  }

  it("shows the byte-granular transferred line, NOT the intent overlay bytes", () => {
    // Regression for the "0B / 260MB at 16%" report. The intent overlay counts
    // only whole-FILE-completed bytes (and is account-wide), so wiring it into
    // the live transferred counter made it disagree with the percent/speed.
    // Even with an active intent overlay claiming 5GB/10GB, the header must
    // render the single-count byte counters the percent is weighted on
    // (2.5MB transferred / 7.5MB expected here) — never the doubled combined
    // total (which would read 15MB here).
    const files = [
      makeFileProgress("a.bin", {
        status: "inProgress",
        progressPercent: 50,
        bytesTransferred: 2_500_000,
        totalBytes: 5_000_000,
      }),
      makeFileProgress("b.bin", {
        status: "pending",
        totalBytes: 2_500_000,
      }),
    ];
    const snapshot = makeSnapshot(files, {
      intentTotalFiles: 100,
      intentCompletedFiles: 50,
      intentTotalBytes: 10_000_000_000,
      intentCompletedBytes: 5_000_000_000,
      intentActive: true,
    });

    renderWithJotai(
      <SyncStatusDialog snapshot={snapshot} open={true} />,
    );

    const summaryTexts = compactSummaryTexts(openPanel());
    expect(summaryTexts).toContain("2.5MB/7.5MB");
    expect(summaryTexts).not.toContain("5GB/10GB");
  });

  it("never shows 0 transferred while a single large file is in flight", () => {
    // The exact screenshot scenario: one 260MB file, 16% uploaded. The intent
    // overlay would read 0 completed bytes (no whole file done yet); the
    // byte-granular counter must show the partial progress instead of "0B".
    const files = [
      makeFileProgress("Air-261.681.18-aarch64.dmg", {
        status: "inProgress",
        progressPercent: 16,
        bytesTransferred: 41_600_000,
        totalBytes: 260_070_000,
      }),
    ];
    const snapshot = makeSnapshot(files, {
      intentTotalFiles: 1,
      intentCompletedFiles: 0,
      intentTotalBytes: 260_070_000,
      intentCompletedBytes: 0,
      intentActive: true,
    });

    renderWithJotai(
      <SyncStatusDialog snapshot={snapshot} open={true} />,
    );

    const summaryTexts = compactSummaryTexts(openPanel());
    // The intent overlay's "0B" must NOT be what we render.
    expect(summaryTexts).not.toContain("0B/260.07MB");
    // The transferred figure tracks the byte-granular counter (~41.6MB).
    expect(summaryTexts.some((t) => /^41\.6MB\//.test(t))).toBe(true);
  });

  it("sums the single-count byte pair across multiple files", () => {
    // No intent overlay: the transferred line sums each file's real size
    // (2.5MB in-flight of a 5MB + 2.5MB plan = 2.5MB / 7.5MB).
    const files = [
      makeFileProgress("a.bin", {
        status: "inProgress",
        progressPercent: 50,
        bytesTransferred: 2_500_000,
        totalBytes: 5_000_000,
      }),
      makeFileProgress("b.bin", {
        status: "pending",
        totalBytes: 2_500_000,
      }),
    ];
    const snapshot = makeSnapshot(files);
    expect(snapshot.intentActive).toBeUndefined();

    renderWithJotai(
      <SyncStatusDialog snapshot={snapshot} open={true} />,
    );

    const summaryTexts = compactSummaryTexts(openPanel());
    expect(summaryTexts).toContain("2.5MB/7.5MB");
  });

  it("keeps the transferred line visible during an encrypt-only phase", () => {
    // Regression for "X of Y | X MB/s doesn't always show". Between file
    // transfers the active file is encrypting (no inProgress file), which used
    // to hide the whole byte line until the upload phase began — so the line
    // blinked out on every handoff. It must stay up through encrypt/decrypt,
    // with the trailing slot showing the phase word instead of a speed.
    const files = [
      makeFileProgress("a.bin", {
        status: "encrypting",
        progressPercent: 50,
        bytesEncrypted: 2_500_000,
        totalBytes: 5_000_000,
      }),
    ];
    const snapshot = makeSnapshot(files);

    renderWithJotai(
      <SyncStatusDialog snapshot={snapshot} open={true} />,
    );

    const summaryTexts = compactSummaryTexts(openPanel());
    expect(summaryTexts).toContain("2.5MB/5MB");
    expect(summaryTexts).toContain("Encrypting");
  });

  it("keeps the transferred line visible during a decrypt-only phase", () => {
    // Symmetric to the encrypt case: a download decrypts AFTER it has fully
    // transferred, so bytesTransferred == totalBytes at the decrypt phase and
    // the line reads the real "5MB/5MB | Decrypting" — not a misleading "0B".
    const files = [
      makeFileProgress("a.bin", {
        action: "download",
        status: "decrypting",
        progressPercent: 100,
        bytesTransferred: 5_000_000,
        totalBytes: 5_000_000,
      }),
    ];
    const snapshot = makeSnapshot(files);

    renderWithJotai(
      <SyncStatusDialog snapshot={snapshot} open={true} />,
    );

    const summaryTexts = compactSummaryTexts(openPanel());
    expect(summaryTexts).toContain("5MB/5MB");
    expect(summaryTexts).toContain("Decrypting");
  });

  it("keeps the transferred line visible while files are still queued (all-pending seam)", () => {
    // F-5: a sync in progress whose files are all still 'pending' (none yet
    // flipped to inProgress/encrypting/decrypting) used to drop the whole byte
    // line because it required an active-status file — even though the plan
    // total is already known. It must stay up reading the session totals
    // ("0B/5MB"); only the speed suffix waits for a real transfer.
    const files = [
      makeFileProgress("queued.bin", {
        status: "pending",
        totalBytes: 5_000_000,
      }),
    ];
    const snapshot = makeSnapshot(files);

    renderWithJotai(
      <SyncStatusDialog snapshot={snapshot} open={true} />,
    );

    const summaryTexts = compactSummaryTexts(openPanel());
    expect(summaryTexts).toContain("0B/5MB");
  });

  it("keeps the speed suffix visible across an encrypt seam once a rate is known", () => {
    // Regression for "upload speed only shows intermittently". The speed is
    // derived from the byte delta across frames (smoothed, retained in a ref).
    // Between files the active file is `encrypting` (no `inProgress` file); the
    // old gate required `hasTransferringFile`, so the suffix blanked on every
    // such seam even though bytes kept climbing and the smoothed speed was
    // still valid. It must now stay on screen (gated on the session + a
    // positive rate, like the byte line) instead of falling back to the phase
    // word.
    const nowSpy = vi.spyOn(Date, "now");
    const session = 100_000;
    const frame = (
      combinedProgressBytes: number,
      status: "inProgress" | "encrypting",
    ) =>
      makeSnapshot(
        [
          makeFileProgress("big.bin", {
            status,
            totalBytes: 10_000_000,
            bytesTransferred: status === "inProgress" ? combinedProgressBytes : 0,
            bytesEncrypted: status === "encrypting" ? combinedProgressBytes : 0,
          }),
        ],
        {
          startedAt: session,
          effectiveInProgress: true,
          combinedProgressBytes,
          combinedBytesExpected: 20_000_000,
        },
      );

    // One store reused across rerenders so the engine-health atom (set to
    // "connected") survives — a fresh store per frame would read unhealthy and
    // settle the widget, hiding the speed for the wrong reason.
    const store = createStore();
    store.set(syncEngineHealthAtom, {
      status: "connected",
      last_check_time: Date.now(),
      last_successful_check: Date.now(),
      consecutive_failures: 0,
      server_version: null,
      error_message: null,
    });
    const view = (combinedProgressBytes: number, status: "inProgress" | "encrypting") => (
      <Provider store={store}>
        <SyncStatusDialog snapshot={frame(combinedProgressBytes, status)} open={true} />
      </Provider>
    );

    // Two transferring frames 1s apart → a measured ~1MB/s rate.
    nowSpy.mockReturnValue(1_000);
    const { rerender } = render(view(1_000_000, "inProgress"));
    nowSpy.mockReturnValue(2_000);
    rerender(view(2_000_000, "inProgress"));

    // Now the active file flips to `encrypting` (the seam) while bytes keep
    // climbing. The speed suffix must persist, NOT revert to "Encrypting".
    nowSpy.mockReturnValue(3_000);
    rerender(view(3_000_000, "encrypting"));

    const summaryTexts = compactSummaryTexts(openPanel());
    expect(summaryTexts.some((t) => t.endsWith("/s"))).toBe(true);
    expect(summaryTexts).not.toContain("Encrypting");

    nowSpy.mockRestore();
  });

  it("renders the Preparing state with no files yet (does not early-return to null)", () => {
    // Regression for "widget takes 5-10s to show after adding a folder". Rust
    // marks widgetState="preparing" + widgetVisible the moment a folder is
    // added — before the plan is built, so totalFiles===0 and the session is
    // not yet active. The early-return used to swallow the card in exactly that
    // state, so the widget only appeared once files populated. It must now show
    // the Preparing card immediately.
    const snapshot = makeSnapshot([], {
      widgetState: "preparing",
      widgetVisible: true,
      effectiveInProgress: false,
    });

    const { container } = renderWithJotai(
      <SyncStatusDialog snapshot={snapshot} open={true} />,
    );

    expect(container.innerHTML).not.toBe("");
    expect(compactSummaryTexts(container)).toContain("Preparing");
  });

  it("renders the compact ring instead of the full card when minimized", () => {
    const files = [
      makeFileProgress("data.csv", {
        status: "inProgress",
        progressPercent: 60,
        bytesTransferred: 600,
        totalBytes: 1000,
      }),
    ];
    const snapshot = makeSnapshot(files);

    renderWithJotai(
      <SyncStatusDialog snapshot={snapshot} open={true} minimized={true} />,
    );

    // Compact ring is shown…
    expect(screen.getByTestId("sync-status-mini")).toBeInTheDocument();
    expect(screen.getByTestId("sync-status-mini-label")).toHaveTextContent("60%");
    // …and the full card's expand toggle / file list are not rendered.
    expect(screen.queryByTestId("sync-status-toggle")).not.toBeInTheDocument();
    expect(screen.queryByTestId("file-item")).not.toBeInTheDocument();
  });

  it("calls onExpand when the minimized ring is clicked", () => {
    const onExpand = vi.fn();
    const files = [
      makeFileProgress("data.csv", {
        status: "inProgress",
        progressPercent: 40,
        bytesTransferred: 400,
        totalBytes: 1000,
      }),
    ];
    const snapshot = makeSnapshot(files);

    renderWithJotai(
      <SyncStatusDialog
        snapshot={snapshot}
        open={true}
        minimized={true}
        onExpand={onExpand}
      />,
    );

    fireEvent.click(screen.getByTestId("sync-status-mini"));
    expect(onExpand).toHaveBeenCalledTimes(1);
  });

  it("shows Complete when Rust fixes stalled active session at 100%", () => {
    // Reproduces the bug scenario: hcfs-client leaves is_active=true due to
    // its file watcher detecting self-generated writes (changes_pending stuck).
    // The Rust fixup_stalled_completion() overrides effectiveCompleted=true
    // even though isActive is still true.
    const files = [
      makeFileProgress("a.txt", { status: "completed", progressPercent: 100, bytesTransferred: 1000, totalBytes: 1000 }),
      makeFileProgress("b.txt", { status: "completed", progressPercent: 100, bytesTransferred: 1000, totalBytes: 1000 }),
      makeFileProgress("c.txt", { status: "completed", progressPercent: 100, bytesTransferred: 1000, totalBytes: 1000 }),
    ];
    const snapshot = makeSnapshot(files, {
      isActive: true,
      overallPercent: 100,
      effectiveCompleted: true,
      effectiveInProgress: false,
      widgetState: "completed",
      statusVariant: "success",
    });

    renderWithJotai(
      <SyncStatusDialog snapshot={snapshot} open={true} />,
    );

    expect(screen.getByText("Complete")).toBeInTheDocument();
  });

  it("shows Complete once the cycle closes with only a vanished file failing", () => {
    // H-080: the session has genuinely ended (isActive=false), so hcfs-client
    // would author statusVariant="error" from `failedFiles > 0` alone. Rust's
    // Gone carve-out rewrites it to success; the widget must follow that
    // verdict rather than re-deriving Failed from the raw count.
    const files = [
      makeFileProgress("a.txt", { status: "completed", progressPercent: 100, bytesTransferred: 1000, totalBytes: 1000 }),
      makeFileProgress("vanished.tmp", {
        status: "error",
        error: "File disappeared before upload — will retry.",
        totalBytes: 500,
      }),
    ];
    const snapshot = makeSnapshot(files, {
      isActive: false,
      overallPercent: 100,
      effectiveCompleted: true,
      effectiveInProgress: false,
      widgetState: "completed",
      statusVariant: "success",
    });

    renderWithJotai(<SyncStatusDialog snapshot={snapshot} open={true} />);

    expect(screen.getByText("Complete")).toBeInTheDocument();
    expect(screen.queryByText("Failed")).not.toBeInTheDocument();
  });

  it("still shows Failed when Rust leaves the error verdict standing", () => {
    const files = [
      makeFileProgress("a.txt", { status: "completed", progressPercent: 100, bytesTransferred: 1000, totalBytes: 1000 }),
      makeFileProgress("big.bin", {
        status: "error",
        error: "Server error (500). Please try again.",
        totalBytes: 500,
      }),
    ];
    const snapshot = makeSnapshot(files, {
      isActive: false,
      overallPercent: 100,
      effectiveCompleted: true,
      effectiveInProgress: false,
      widgetState: "completed",
      statusVariant: "error",
    });

    renderWithJotai(<SyncStatusDialog snapshot={snapshot} open={true} />);

    expect(screen.getByText("Failed")).toBeInTheDocument();
  });
});
