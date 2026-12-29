import { describe, expect, it } from "vitest";
import { cardView, destinationText, wantsProgress } from "@/app/capture-preview/previewCard";
import type { CapturePreviewCard } from "@/app/lib/tauri/capture";
import type { RemoteUploadProgress } from "@/app/lib/remote-upload/remoteUploadFeed";
import type { FileProgress } from "@/app/lib/types/syncSnapshot";

const NAME = "Recording 2026-09-29 at 15.42.10.mp4";

const NO_ACTIONS = { retry: false, discard: false, copyLink: false, mintLink: false, revokeLink: false, reveal: false, upgrade: false };

const card = (status: CapturePreviewCard["status"], over: Partial<CapturePreviewCard> = {}): CapturePreviewCard => ({
  id: 1,
  kind: "recording",
  fileName: NAME,
  driveLabel: "Work",
  driveName: "Work",
  remote: false,
  status,
  relPath: `Captures/${NAME}`,
  link: { state: "none" },
  actions: NO_ACTIONS,
  ...over,
});

const failed = (message = "offline") => ({ state: "failed" as const, message, reason: "offline" as const, retryable: true });

const remote = (over: Partial<RemoteUploadProgress> = {}): RemoteUploadProgress => ({
  batchId: 1,
  path: `Captures/${NAME}`,
  fileName: NAME,
  label: "Work",
  bytesTransferred: 62,
  totalBytes: 100,
  status: "inProgress",
  ...over,
});

const engine = (over: Partial<FileProgress> = {}): FileProgress =>
  ({
    path: `/Users/me/Work/Captures/${NAME}`,
    fileName: NAME,
    label: "Work",
    action: "upload",
    status: "inProgress",
    progressPercent: 40,
    bytesEncrypted: 100,
    bytesTransferred: 40,
    totalBytes: 100,
    ...over,
  }) as FileProgress;

describe("a direct upload", () => {
  it("follows this capture's own upload row", () => {
    expect(cardView(card({ state: "uploading" }), remote(), []).text).toBe("Uploading · 62%");
  });

  // The visible line ticks; a screen reader hears "Uploading" once.
  it("announces the upload once, not each percent", () => {
    const at = (bytesTransferred: number) => cardView(card({ state: "uploading" }), remote({ bytesTransferred }), []);
    expect(at(10).text).toBe("Uploading · 10%");
    expect(at(62).text).toBe("Uploading · 62%");
    expect(new Set([at(10).announce, at(40).announce, at(62).announce])).toEqual(new Set(["Uploading"]));
    const done = cardView(card({ state: "uploaded", linkCopied: true }, { linkText: "Public link copied" }), null, []);
    expect(done.announce).toBe("Uploaded · Public link copied");
  });

  // The link is made first, from the capture, before the file goes into the drive.
  it("shows the link's own upload while the link is made, in Rust's words", () => {
    const making = card({ state: "uploading" }, { link: { state: "creating" }, linkText: "Uploading link 40%, about 30 s left", linkPercent: 40 });
    expect(cardView(making, remote(), [])).toMatchObject({ percent: 40, text: "Uploading link 40%, about 30 s left", announce: "Making link", done: false });
    const preparing = card({ state: "uploading" }, { link: { state: "creating" }, linkText: "Preparing link…" });
    expect(cardView(preparing, null, [])).toMatchObject({ percent: null, text: "Preparing link…" });
  });

  // The link is out (copied) before its upload ends: the line says both, the
  // bar follows the upload, and a screen reader hears that it was copied.
  it("says the link is copied while its upload runs, with the upload's bar", () => {
    const out = card(
      { state: "uploading" },
      { link: { state: "uploading", copied: true }, linkText: "Link copied, uploading 40%, about 30 s left", linkPercent: 40 },
    );
    expect(cardView(out, remote(), [])).toMatchObject({
      percent: 40,
      text: "Link copied, uploading 40%, about 30 s left",
      announce: "Link copied",
      done: false,
      settled: false,
    });
  });

  it("goes on saying the link is copied while the file goes into the drive", () => {
    const out = card({ state: "uploading" }, { link: { state: "public", copied: true }, linkText: "Public link copied" });
    expect(cardView(out, remote(), [])).toMatchObject({ percent: 62, text: "Uploading · 62% · Public link copied", announce: "Uploading · Public link copied" });
    expect(cardView(out, null, []).text).toBe("Preparing upload… · Public link copied");
  });

  it("goes on saying a copied link won't open while the file goes into the drive", () => {
    const broken = card(
      { state: "uploading" },
      { link: { state: "broken", message: "x" }, linkText: "Copied link won't open" },
    );
    expect(cardView(broken, remote(), [])).toMatchObject({
      text: "Uploading · 62% · Copied link won't open",
      announce: "Uploading · Copied link won't open",
    });
  });

  it("ignores another file's row, or the same name in another drive", () => {
    expect(cardView(card({ state: "uploading" }), remote({ path: "Captures/x.png" }), []).percent).toBeNull();
    expect(cardView(card({ state: "uploading" }), remote({ label: "Photos" }), []).percent).toBeNull();
  });

  it("holds at 99 until Rust says it is uploaded, then says Rust's line about the link", () => {
    expect(cardView(card({ state: "uploading" }), remote({ bytesTransferred: 100 }), []).percent).toBe(99);
    const done = cardView(card({ state: "uploaded", linkCopied: true }, { linkText: "Public link copied" }), null, []);
    expect(done).toMatchObject({ percent: 100, done: true, text: "Uploaded · Public link copied" });
    expect(cardView(card({ state: "uploaded", linkCopied: false }), null, []).text).toBe("Uploaded");
  });

  // "Uploaded · Copied link won't open" read as two answers at once.
  it("leads with the link when the copied link's upload failed, and stays up", () => {
    const broken = card(
      { state: "uploaded", linkCopied: false },
      { link: { state: "broken", message: "x" }, linkText: "Copied link won't open", settled: false },
    );
    expect(cardView(broken, null, [])).toMatchObject({
      text: "Link failed",
      announce: "Link failed",
      linkFailed: true,
      done: true,
      failed: false,
      settled: false,
    });
    const linked = card({ state: "uploaded", linkCopied: true }, { linkText: "Public link copied" });
    expect(cardView(linked, null, []).linkFailed).toBe(false);
  });

  it("says it failed; Rust's reason is on its own line", () => {
    expect(cardView(card(failed()), null, [])).toMatchObject({ failed: true, waiting: false, done: false, text: "Couldn't upload" });
  });

  it("waits, not fails, while nobody has chosen where captures go", () => {
    const waiting = card({ state: "failed", message: "Kept", reason: "needsFolder", retryable: true });
    expect(cardView(waiting, null, [])).toMatchObject({ failed: true, waiting: true, text: "Waiting for a folder" });
  });
});

describe("a capture in a synced drive", () => {
  const syncing = card({ state: "syncing", linkCopied: true });

  it("waits for the sync queue to pick it up", () => {
    expect(cardView(syncing, null, [])).toMatchObject({ percent: null, text: "Saved · waiting for sync", done: false });
  });

  // The sync line alone would hide that the link already in chat is dead.
  it("says a copied link won't open while the file syncs", () => {
    const broken = card(
      { state: "syncing", linkCopied: false },
      { link: { state: "broken", message: "x" }, linkText: "Copied link won't open" },
    );
    expect(cardView(broken, null, [])).toMatchObject({
      text: "Saved · waiting for sync · Copied link won't open",
      announce: "Saved · waiting for sync · Copied link won't open",
    });
    expect(cardView(broken, null, [engine()]).text).toBe("Uploading · 40% · Copied link won't open");
  });

  it("follows the sync engine's row for this file, joined on its path in the drive", () => {
    expect(cardView(syncing, null, [engine()]).text).toBe("Uploading · 40%");
    expect(cardView(syncing, null, [engine({ label: "Other" })]).percent).toBeNull();
    // Same name, another folder: not this capture.
    expect(cardView(syncing, null, [engine({ path: `/Users/me/Work/Old/${NAME}` })]).percent).toBeNull();
    // A Windows path joins too.
    expect(cardView(syncing, null, [engine({ path: `C:\\Users\\me\\Work\\Captures\\${NAME}` })]).percent).toBe(40);
  });

  // Rust follows the row and moves the card itself; a progress row never
  // finishes or fails the card on its own.
  it("leaves done and failed to Rust", () => {
    expect(cardView(syncing, null, [engine({ status: "completed", bytesTransferred: 100 })])).toMatchObject({
      done: false,
      failed: false,
      percent: 99,
    });
    expect(cardView(syncing, null, [engine({ status: "error" })])).toMatchObject({ done: false, failed: false });
    expect(cardView(card({ state: "uploaded", linkCopied: true }), null, [])).toMatchObject({ done: true });
  });
});

describe("wantsProgress", () => {
  it("listens only while there is an upload to follow", () => {
    expect(wantsProgress(null)).toBe(false);
    expect(wantsProgress(card({ state: "uploading" }))).toBe(true);
    expect(wantsProgress(card({ state: "syncing", linkCopied: false }))).toBe(true);
    expect(wantsProgress(card({ state: "uploaded", linkCopied: true }))).toBe(false);
    expect(wantsProgress(card(failed("x")))).toBe(false);
  });
});

describe("destinationText", () => {
  it("names where the file went", () => {
    expect(destinationText(card({ state: "uploading" }))).toBe("Work › Captures");
  });

  // The captures folder can be moved: the line follows the card's own path
  // rather than always adding "Captures".
  it("follows a chosen folder, however deep", () => {
    expect(destinationText(card({ state: "uploading" }, { relPath: "Clients/Acme/Shot.png" }))).toBe(
      "Work › Clients › Acme",
    );
  });

  it("names only the drive when captures go to its top level", () => {
    expect(destinationText(card({ state: "uploading" }, { relPath: "Shot.png" }))).toBe("Work");
  });
});

describe("following a synced capture", () => {
  // A name macOS wrote decomposed ("e" plus a combining accent) is the same
  // file as the composed name Rust gave the card.
  it("joins the engine's row in either Unicode form", () => {
    const composed = "Capture d\u2019\u00e9cran 2026-09-30 \u00e0 13.53.34.png";
    const decomposed = composed.normalize("NFD");
    expect(decomposed).not.toBe(composed);
    const c = card({ state: "syncing", linkCopied: true }, { fileName: composed, relPath: `Captures/${composed}` });
    const row = engine({ path: `Captures/${decomposed}`, fileName: decomposed });
    expect(cardView(c, null, [row]).text).toBe("Uploading · 40%");
  });

  it("is finished only when Rust says it settled", () => {
    const creating = card({ state: "uploaded", linkCopied: false }, { link: { state: "creating" }, settled: false });
    expect(cardView(creating, null, [])).toMatchObject({ done: true, settled: false });
    const settled = card({ state: "uploaded", linkCopied: true }, { settled: true });
    expect(cardView(settled, null, [])).toMatchObject({ done: true, settled: true });
    // A card from before Rust sent `settled` is finished once uploaded.
    expect(cardView(card({ state: "uploaded", linkCopied: true }), null, []).settled).toBe(true);
    expect(cardView(card({ state: "syncing", linkCopied: true }), null, []).settled).toBe(false);
  });
});
