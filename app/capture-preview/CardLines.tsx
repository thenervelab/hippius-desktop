"use client";

import { AlertCircle, Check, Clock, Info } from "lucide-react";
import type { CapturePreviewCard } from "@/app/lib/tauri/capture";
import { GLASS_FOCUS, GLASS_MUTED } from "@/app/lib/capture/glass";
import { barOffsetMs, type Countdown } from "./autoHide";
import type { CardTip } from "./cardTip";
import { destinationText, type CardView } from "./previewCard";

/** Save to Desktop's outcome, in Rust's words. */
export interface DesktopNote {
  text: string;
  failed: boolean;
}

const LINE = "text-[11.5px] leading-4";

/**
 * The card's first line: how the upload stands. Only its words are live, for
 * a screen reader, and not its percent: the visible line ticks with each
 * update, which would be read out every time.
 */
export function StatusLine({ card, view, tip }: { card: CapturePreviewCard; view: CardView; tip: CardTip }) {
  return (
    <p className="flex items-center gap-1.5 text-[12px] leading-[18px] text-white/75">
      {view.done && <Check aria-hidden className="size-3.5 shrink-0 text-drive-success" />}
      {view.waiting && <Clock aria-hidden className="size-3.5 shrink-0 text-white/60" />}
      {view.failed && !view.waiting && <AlertCircle aria-hidden className="size-3.5 shrink-0 text-drive-danger-solid" />}
      <span aria-hidden className="truncate">
        {view.text}
      </span>
      {card.linkInfo && (
        // Why the card shows only the link's upload: the link has its own
        // copy, and the backup to Drive is in the upload list. Named by its
        // label and described by the card's tooltip, on hover (Rust's
        // pointer) and keyboard focus alike.
        <button
          type="button"
          aria-label="About this upload"
          data-testid="capture-link-info"
          {...tip("link-info", card.linkInfo)}
          className={`-my-1 grid size-5 shrink-0 place-items-center rounded-full text-white/60 hover:text-white ${GLASS_FOCUS}`}
        >
          <Info aria-hidden className="size-3.5" />
        </button>
      )}
      <span role="status" aria-live="polite" className="sr-only">
        {view.announce}
      </span>
    </p>
  );
}

/**
 * The card's second line, one thing at a time so the card keeps its height
 * and nothing is cut off at its top: what just went wrong or right with an
 * action, else Rust's line about the capture, else who can open the link,
 * else where the file went.
 */
export function SecondLine({
  card,
  copyFailed,
  desktopNote,
  tip,
}: {
  card: CapturePreviewCard;
  copyFailed: boolean;
  desktopNote: DesktopNote | null;
  tip: CardTip;
}) {
  if (copyFailed) {
    return (
      <p role="alert" className={`truncate ${LINE} text-drive-danger`} data-testid="capture-copy-failed">
        Couldn&apos;t copy the link.
      </p>
    );
  }
  if (desktopNote) {
    // A long name is cut short; the card's own tooltip shows it whole.
    return (
      <p
        role={desktopNote.failed ? "alert" : "status"}
        {...tip("desktop", desktopNote.text)}
        className={`truncate ${LINE} ${desktopNote.failed ? "text-drive-danger" : "text-white/85"}`}
        data-testid="capture-desktop-note"
      >
        {desktopNote.text}
      </p>
    );
  }
  // While a copied link still uploads, "Keep Hippius open" (the link's note)
  // wins over the notice: quitting then leaves a link that never opens.
  if (card.notice && card.link.state !== "uploading") {
    return (
      <p className={`line-clamp-2 ${LINE} text-white/85`} data-testid="capture-notice">
        {card.notice}
      </p>
    );
  }
  // A link's note says who can open it; where the file went is then in the
  // tooltip. More > Manage link changes it.
  const destination = destinationText(card);
  return (
    <p
      className={`truncate ${LINE} ${GLASS_MUTED}`}
      {...tip("destination", destination)}
      data-testid={card.linkNote ? "capture-link-note" : undefined}
    >
      {card.linkNote || destination}
    </p>
  );
}

/** The upload's bar; with no percent yet, a short one that pulses. */
export function UploadBar({ percent }: { percent: number | null }) {
  return (
    <div
      className="h-1 overflow-hidden rounded-full bg-white/15"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent ?? undefined}
      aria-label="Upload progress"
    >
      <div
        className={`h-full rounded-full bg-drive-accent transition-[width] duration-300 motion-reduce:transition-none ${
          percent === null ? "w-1/4 animate-pulse motion-reduce:animate-none" : ""
        }`}
        style={percent === null ? undefined : { width: `${Math.max(4, percent)}%` }}
      />
    </div>
  );
}

/**
 * The time left before the card slides away. It stays put while held, paused,
 * so the card does not change height under the pointer, and runs on from
 * there when let go. Each pause draws it afresh where the countdown stopped (a
 * negative delay), so the bar and the timer cannot drift apart.
 */
export function AutoHideBar({ countdown }: { countdown: Countdown | null }) {
  return (
    <div className="h-0.5 overflow-hidden rounded-full bg-white/10" aria-hidden data-testid="auto-hide-timer">
      {countdown && (
        <div
          key={countdown.leftMs}
          className="capture-card-timer h-full bg-white/35"
          style={{
            animationDuration: `${countdown.totalMs}ms`,
            animationDelay: `${-barOffsetMs(countdown)}ms`,
            animationPlayState: countdown.runningSince === null ? "paused" : "running",
          }}
        />
      )}
    </div>
  );
}
