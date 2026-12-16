// The viewer's More menu offers "Edit image" for the pictures the Drive row's
// menu offers it for, and opens the editor after closing itself.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";

// Capture on for this computer: the flag AND Rust's support. Production
// carries the flag everywhere, so support alone decides (see the last test).
const capture = vi.hoisted(() => ({ availability: "available" as "available" | "unavailable" | "unknown" }));
vi.mock("@/app/lib/capture/useCaptureAvailability", () => ({ useCaptureAvailability: () => capture.availability }));
const openFileInEditor = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock("@/app/lib/tauri/captureEditor", () => ({ openFileInEditor }));
const memberLabels = vi.hoisted(() => ({ set: new Set<string>() }));
vi.mock("@/app/lib/hooks/useSharedDriveRoles", () => ({
  useMemberDriveLabels: () => memberLabels.set,
  useWritableMemberDriveLabels: () => new Set<string>(),
}));
vi.mock("@/app/lib/wallet-auth-context", () => ({ useWalletAuth: () => ({ polkadotAddress: "5Acct" }) }));
vi.mock("@/app/contexts/FileSelectionContext", () => ({ useFileSelection: () => ({ enterSelectionModeAndSelectFile: vi.fn(), trashNowRef: { current: null } }) }));
vi.mock("../FileViewerThumbnailStrip", () => ({ default: () => null }));
vi.mock("../FileViewerTitle", () => ({ default: () => null }));
// The viewer's Copy link is covered by FileViewerLayoutCopyLink.test.tsx.
vi.mock("../../useExistingLinks", () => ({
  useExistingLinks: () => ({ linkFor: () => null, isLoadingFor: () => false }),
}));
vi.mock("../../useCopyExistingLink", () => ({ useCopyExistingLink: () => vi.fn() }));

import FileViewerLayout from "../FileViewerLayout";
import { chooseFromMoreMenu, openMoreMenu } from "./moreMenu";

const picture = (over: Partial<FormattedUserFile> = {}) =>
  ({
    name: "Shot.png",
    actualFileName: "Captures/Shot.png",
    label: "Captures",
    source: "/Users/me/Hippius Captures/Shot.png",
    fileId: "f-1",
    arionCid: "cid-1",
    isAssigned: true,
    ...over,
  }) as unknown as FormattedUserFile;

function show(file: FormattedUserFile, onClose = vi.fn()) {
  render(
    <FileViewerLayout file={file} allFiles={[file]} onClose={onClose} onNavigate={() => {}} handleFileDownload={() => {}}>
      <div />
    </FileViewerLayout>,
  );
  return onClose;
}

beforeEach(() => {
  // jsdom has no scrolling; the dialog's scroll lock calls it.
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
  openFileInEditor.mockClear();
  memberLabels.set = new Set();
  capture.availability = "available";
});

describe("the viewer's Edit image item", () => {
  it("opens the picture in the editor after closing the viewer", () => {
    const onClose = show(picture());
    chooseFromMoreMenu("Edit image");
    expect(onClose).toHaveBeenCalled();
    expect(openFileInEditor).toHaveBeenCalledWith("Captures", "Captures/Shot.png", { fileId: "f-1", arionHash: "cid-1" });
  });

  it("is offered for a JPEG too", () => {
    show(picture({ name: "Photo.JPG", actualFileName: "Photos/Photo.JPG" }));
    expect(openMoreMenu()).toContain("Edit image");
  });

  it("is not offered for a file the editor cannot save, whose other items stay", () => {
    show(picture({ name: "Clip.mp4", actualFileName: "Captures/Clip.mp4" }));
    const items = openMoreMenu();
    expect(items).toContain("Rename");
    expect(items).not.toContain("Edit image");
  });

  it("is not offered in a drive shared with this account", () => {
    memberLabels.set = new Set(["Captures"]);
    show(picture());
    expect(openMoreMenu()).not.toContain("Edit image");
  });

  // A production build on Windows or Linux: the flag is on, Rust says no.
  it("is not offered where capture is unavailable on this computer, or not known yet", () => {
    capture.availability = "unavailable";
    show(picture());
    expect(openMoreMenu()).not.toContain("Edit image");
    cleanup();
    capture.availability = "unknown";
    show(picture());
    expect(openMoreMenu()).not.toContain("Edit image");
  });
});
