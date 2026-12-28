import type { CapturePreviewCard } from "@/app/lib/tauri/capture";
import type { RemoteUploadProgress } from "@/app/lib/remote-upload/remoteUploadFeed";
import type { FileProgress } from "@/app/lib/types/syncSnapshot";
import { cappedPercent } from "@/app/lib/upload-feed/percent";

/**
 * What the capture card says, decided without React so it can be tested.
 *
 * Rust owns what happened (`capture::preview`): the status, including a
 * synced capture's move from `syncing` to `uploaded` or `failed` (Rust
 * follows the sync engine's row by the file's path), the line about the link
 * and which buttons apply. This only draws the percent of an upload in
 * flight, joined on the row's path, and never decides from a progress row
 * that a capture is done or failed: a percent row that says "completed" still
 * shows 99% until Rust says `uploaded`.
 */

/**
 * How long a finished card stays before it slides away. The pointer on it,
 * or keyboard focus in it, holds it for as long as it stays, so reaching for
 * a button never races the card; letting go runs on the time it had left
 * (`autoHide.ts`) rather than starting the wait over.
 */
export const AUTO_HIDE_MS = 10_000;

/**
 * How far, in CSS pixels, the pointer moves with the button held before a
 * press on the card's picture is a drag rather than a click.
 */
export const DRAG_THRESHOLD_PX = 4;

export interface CardView {
  /** 0 to 100, or null while nothing has been sent yet. */
  percent: number | null;
  /** The status line. */
  text: string;
  /**
   * What a screen reader is told: the status line without its percent, so
   * it hears "Uploading" once, then how the upload ended, not every tick.
   * The progress bar still carries the percent for anyone who asks.
   */
  announce: string;
  /** The file is in the drive. */
  done: boolean;
  /** Rust says the card is finished (in the drive, link settled): it may slide away. */
  settled: boolean;
  failed: boolean;
  /**
   * In the drive, but the link that was copied won't open: its own upload
   * failed. The card leads with that ("Link failed"), not with "Uploaded",
   * and Retry, which makes a new link, is its main action.
   */
  linkFailed: boolean;
  /**
   * Not uploaded because nobody has said where captures go yet. Still a
   * `failed` status to Rust (the file is kept and Retry asks for the folder),
   * but the card waits instead of alarming: no red, and "Choose folder".
   */
  waiting: boolean;
}

/**
 * `path` is this card's file: the drive-relative `Captures/<name>`, or a local
 * path ending in it. Compared in NFC, as Rust does (`same_drive_path`): a name
 * macOS wrote decomposed ("e" plus an accent) is the same name.
 */
function sameFile(card: CapturePreviewCard, row: { path: string; label: string } | null | undefined): boolean {
  if (!row || row.label !== card.driveLabel) return false;
  const path = row.path.replace(/\\/g, "/").normalize("NFC");
  const rel = card.relPath.normalize("NFC");
  return path === rel || path.endsWith(`/${rel}`);
}

export function cardView(
  card: CapturePreviewCard,
  remoteRow: RemoteUploadProgress | null,
  syncFiles: readonly FileProgress[],
): CardView {
  const status = card.status;
  switch (status.state) {
    case "uploading": {
      // The link is made first, from the capture itself, before the file
      // goes into the drive: while it is, Rust's line says how far it is.
      // It is out (copied) before its upload ends, and the line says both.
      if ((card.link.state === "creating" || card.link.state === "uploading") && card.linkText) {
        return {
          percent: card.linkPercent ?? null,
          text: card.linkText,
          announce: card.link.state === "uploading" ? (card.link.copied ? "Link copied" : "Link ready") : "Making link",
          done: false,
          settled: false,
          failed: false,
          linkFailed: false,
          waiting: false,
        };
      }
      const percent = remoteRow && sameFile(card, remoteRow) ? cappedPercent(remoteRow.bytesTransferred, remoteRow.totalBytes) : null;
      // A link already made goes on saying so while the file goes into the
      // drive, and so does a copied link that won't open.
      const linkOut = card.link.state === "public" || card.link.state === "broken" ? card.linkText : undefined;
      return {
        percent,
        text: joinLink(percent === null ? "Preparing upload…" : `Uploading · ${percent}%`, linkOut),
        announce: joinLink(percent === null ? "Preparing upload…" : "Uploading", linkOut),
        done: false,
        settled: false,
        failed: false,
        linkFailed: false,
        waiting: false,
      };
    }
    case "syncing": {
      const row = syncFiles.find((f) => sameFile(card, f));
      const percent = row ? cappedPercent(row.bytesTransferred, row.totalBytes) : null;
      // A copied link that won't open is said while the file syncs too: the
      // sync line alone would hide that the link in chat is dead.
      const broken = card.link.state === "broken" ? card.linkText : undefined;
      return {
        percent,
        text: joinLink(percent === null ? "Saved · waiting for sync" : `Uploading · ${percent}%`, broken),
        announce: joinLink(percent === null ? "Saved · waiting for sync" : "Uploading", broken),
        done: false,
        settled: false,
        failed: false,
        linkFailed: false,
        waiting: false,
      };
    }
    case "uploaded":
      // In the drive, but the link handed out won't open. That is what the
      // person needs to know, so it is the whole line; "Uploaded" beside
      // "won't open" read as a contradiction. Rust's note under it says why
      // and what Retry does.
      if (card.link.state === "broken") {
        return {
          percent: 100,
          text: "Link failed",
          announce: "Link failed",
          done: true,
          settled: card.settled ?? false,
          failed: false,
          linkFailed: true,
          waiting: false,
        };
      }
      return {
        percent: 100,
        text: joinLink("Uploaded", card.linkText),
        announce: joinLink("Uploaded", card.linkText),
        done: true,
        settled: card.settled ?? true,
        failed: false,
        linkFailed: false,
        waiting: false,
      };
    case "failed":
      return status.reason === "needsFolder"
        ? { percent: null, text: "Waiting for a folder", announce: "Waiting for a folder", done: false, settled: false, failed: true, linkFailed: false, waiting: true }
        : { percent: null, text: "Couldn't upload", announce: "Couldn't upload", done: false, settled: false, failed: true, linkFailed: false, waiting: false };
  }
}

/** The status line with Rust's sentence about the link after it, when there is one. */
function joinLink(status: string, linkText: string | undefined): string {
  return linkText ? `${status} · ${linkText}` : status;
}

/**
 * Where the file is going, on the card's own line under the status: the
 * drive, then the folders of the card's own path. The captures folder can be
 * changed (or be the drive itself), so the path is read, never assumed.
 */
export function destinationText(card: CapturePreviewCard): string {
  const folders = card.relPath.split("/").filter(Boolean).slice(0, -1);
  return [card.driveName, ...folders].join(" › ");
}

/** Whether the card listens to upload progress: only while there is some to show. */
export function wantsProgress(card: CapturePreviewCard | null): boolean {
  return card?.status.state === "uploading" || card?.status.state === "syncing";
}
