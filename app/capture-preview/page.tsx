"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type DragEvent, type MouseEvent, type PointerEvent } from "react";
import { onTauriEvent } from "@/app/lib/utils/tauriListeners";
import {
  BarChart3,
  Check,
  FolderOpen,
  FolderPlus,
  FolderSearch,
  Link2,
  MonitorDown,
  Pencil,
  RotateCw,
  Settings2,
  Sparkles,
  Trash2,
  Video,
  X,
} from "lucide-react";
import "@/app/lib/capture/floating-window.css";
import "./capture-preview.css";
import {
  copyCapturePreviewLink,
  discardCapturePreview,
  dismissCapturePreview,
  editCapturePreview,
  getCapturePreview,
  getCapturePreviewPointer,
  startCapturePreviewDrag,
  manageCapturePreviewLink,
  mintCapturePreviewLink,
  openCapturePreviewInsights,
  retryCapturePreview,
  revealCapturePreview,
  revokeCapturePreviewLink,
  saveCapturePreviewToDesktop,
  showCapturePreviewInFolder,
  upgradeFromCapturePreview,
  type CapturePreviewCard,
} from "@/app/lib/tauri/capture";
import { getEngagementFeatures } from "@/app/lib/tauri/shareInsights";
import { GLASS_BUTTON, GLASS_FOCUS, GLASS_MUTED, GLASS_PANEL } from "@/app/lib/capture/glass";
import { fileManagerLabel } from "@/app/lib/utils/isMacPlatform";
import { markedAt } from "@/app/lib/capture/rustHover";
import { useRustState } from "@/app/lib/capture/useRustState";
import { focusFromKeyboard } from "@/app/lib/capture/keyNav";
import { useBarTooltip } from "@/app/components/capture/BarTooltip";
import { AutoHideBar, SecondLine, StatusLine, UploadBar, type DesktopNote } from "./CardLines";
import { QuestionAnswers, QuestionText, type Question } from "./CardQuestion";
import { ICON_ACTION, PRIMARY_ACTION, SECONDARY_ACTION } from "./cardStyles";
import { CARD_TIP, cardTips, type CardTip } from "./cardTip";
import { MoreMenu, type MoreMenuItem } from "./MoreMenu";
import { DRAG_THRESHOLD_PX, cardView, wantsProgress } from "./previewCard";
import { useAutoHide } from "./useAutoHide";
import { useUploadProgress } from "./useUploadProgress";

/** How long "Copied" shows before the button reads "Copy link" again. */
const COPIED_MS = 1500;
/** How long "Saved to your Desktop as ..." stays in the card's second line. */
const DESKTOP_NOTE_MS = 4000;
/** How often the window asks where the pointer is while a card is up. */
const POINTER_POLL_MS = 100;
const DESKTOP_FAILED = "Couldn't save to your Desktop.";

/**
 * Save to Desktop's refusal: Rust's own sentence for a refusal it explains
 * (`Validation`: the file is gone, no Desktop folder), else a plain line
 * rather than a system error's text.
 */
function desktopFailureText(error: unknown): string {
  const e = error as { kind?: unknown; message?: unknown } | null;
  return e?.kind === "Validation" && typeof e.message === "string" && e.message ? e.message : DESKTOP_FAILED;
}

/**
 * The card that slides into the corner after a capture, like the macOS
 * screenshot thumbnail: the picture, the upload as it happens, and one click
 * to the folder it went into. Opened by Rust without taking focus, and kept
 * out of any later capture.
 *
 * Dark glass whatever the app's theme, as the capture bar and macOS's own
 * thumbnail are: it floats over other apps.
 *
 * Rust decides the buttons (`card.actions`) and words the link
 * (`card.linkText`); the card only draws them. Actions are one row: one
 * primary (Show in folder), one compact secondary (Copy link / Create link)
 * and a "More" menu holding Show in Finder / Explorer and Revoke link, so no
 * label ever wraps. A failed card offers Upgrade / Retry / Discard the same
 * way, Discard becoming an icon when all three are there.
 *
 * No native `title`: the card is never the key window, so macOS showed none
 * (and no `:hover`). The card asks Rust where the pointer is, lights what is
 * under it and names it in the capture bar's own tooltip, inside the window.
 *
 * Sized for Rust's 316 x 346 pt window in every state (16:9 picture, the
 * failure reason on one line with the whole of it in the tooltip, a notice on
 * two): the card sits at the window's bottom, so anything taller is cut off
 * at the TOP, close button first.
 */
export default function CapturePreviewPage() {
  const { value: card } = useRustState(getCapturePreview, "capture_preview_changed");
  const box = useRef<HTMLDivElement | null>(null);
  const [hovered, setHovered] = useState(false);
  // What the pointer is on, by its `CARD_TIP` key.
  const [pointed, setPointed] = useState<string | null>(null);
  // The bar's tooltip, shown for what Rust's pointer is on (and, when the
  // window does get hover or focus, from the elements' own events).
  const { tipProps, showAt, tooltip } = useBarTooltip();

  // macOS sends no hover to the card's window (it is never key), so while a
  // card is up, ask Rust where the pointer is: on the card it holds the card
  // as hover would, and what it is on is lit and named in the tooltip.
  const up = card !== null;
  useEffect(() => {
    if (!up) return;
    let inside = false;
    let on: Element | null = null;
    let stopped = false;
    const poll = window.setInterval(() => {
      void getCapturePreviewPointer()
        .then((at) => {
          const edges = box.current?.getBoundingClientRect();
          if (stopped || !edges) return;
          const now = !!at && at[0] >= edges.left && at[0] <= edges.right && at[1] >= edges.top && at[1] <= edges.bottom;
          // By element, not by key: a new capture's card has new elements
          // under a pointer that did not move.
          const el = at ? markedAt({ x: at[0], y: at[1] }, { left: 0, top: 0 }, CARD_TIP) : null;
          if (el !== on) {
            on = el;
            const key = el?.getAttribute(CARD_TIP) ?? null;
            setPointed(key);
            showAt(key, el);
          }
          if (now === inside) return;
          inside = now;
          setHovered(now);
        })
        .catch(() => undefined);
    }, POINTER_POLL_MS);
    return () => {
      stopped = true;
      window.clearInterval(poll);
    };
  }, [up, showAt]);

  if (!card) return null;
  return (
    <div className="flex h-full w-full items-end justify-end p-1.5">
      <div
        ref={box}
        data-testid="capture-card"
        className={`capture-card-enter relative w-full overflow-hidden rounded-[14px] p-2 ${GLASS_PANEL}`}
        // Mouse events too: a window that is not key may get no pointer events
        // on some WebViews, and the hold must work there as well.
        onPointerEnter={() => setHovered(true)}
        onMouseEnter={() => setHovered(true)}
        onPointerLeave={() => setHovered(false)}
        onMouseLeave={() => setHovered(false)}
      >
        {/* Keyed by capture: an answer still on its way for the last one
            (a copied link, a file saved to the Desktop) has no card to show on. */}
        <PreviewCard key={card.id} card={card} hovered={hovered} pointed={pointed} tip={cardTips(tipProps)} tooltip={tooltip} />
      </div>
    </div>
  );
}

/**
 * One capture's card, from its first status to its last. The window around it
 * (the glass, the pointer, the tooltip) is the page's and outlives it.
 */
function PreviewCard({
  card,
  hovered,
  pointed,
  tip,
  tooltip,
}: {
  card: CapturePreviewCard;
  /** The pointer is on the card. */
  hovered: boolean;
  /** What the pointer is on, by its `CARD_TIP` key. */
  pointed: string | null;
  tip: CardTip;
  tooltip: React.ReactNode;
}) {
  const { actions } = card;
  const { row, syncFiles } = useUploadProgress(wantsProgress(card));
  const view = cardView(card, row, syncFiles);
  const [busy, setBusy] = useState(false);
  // Copy link's outcome: "Copied" for a moment, or the button offering to try again.
  const [copyResult, setCopyResult] = useState<{ failed: boolean } | null>(null);
  const [desktopNote, setDesktopNote] = useState<DesktopNote | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  // Discard and Revoke link ask first, in the card itself.
  const [asking, setAsking] = useState<Question | null>(null);
  // The picture is being dragged out as a file, until Rust says the drag is over.
  const [dragging, setDragging] = useState(false);
  const copied = copyResult?.failed === false;
  const copyFailed = copyResult?.failed === true;

  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopyResult(null), COPIED_MS);
    return () => window.clearTimeout(t);
  }, [copied, copyResult]);
  useEffect(() => {
    if (!desktopNote) return;
    const t = window.setTimeout(() => setDesktopNote(null), DESKTOP_NOTE_MS);
    return () => window.clearTimeout(t);
  }, [desktopNote]);

  // Rust's word that a drag of the picture is over (dropped or cancelled).
  useEffect(() => {
    const unlisten = onTauriEvent("capture_preview_drag_ended", () => setDragging(false));
    return () => {
      unlisten();
    };
  }, []);

  // Whether the server has link Insights: the card has no capabilities of
  // its own, so it asks Rust once there is a link. Unknown reads as no, so
  // nothing shows that cannot open.
  const [insightsAvailable, setInsightsAvailable] = useState(false);
  const hasLinkToManage = actions.manageLink ?? false;
  useEffect(() => {
    if (!hasLinkToManage) return;
    let alive = true;
    void getEngagementFeatures()
      .then((f) => alive && setInsightsAvailable(f.insights))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [hasLinkToManage]);

  // Keyboard focus in the card holds it the way the pointer does. A click's
  // focus does not, or the card would stay up until its window lost focus.
  // Focus and blur keep this up to date, but a focused button that goes away
  // (a More item closing its menu) takes the focus with it and no blur
  // reaches React, so it is read again after every render too. Only while the
  // card's window has focus: switching to another app lets go, though the
  // button stays the page's active element.
  const root = useRef<HTMLDivElement | null>(null);
  const [keyboardIn, setKeyboardIn] = useState(false);
  const readKeyboard = useCallback(() => {
    const el = document.activeElement;
    setKeyboardIn(document.hasFocus() && !!el && !!root.current?.contains(el) && focusFromKeyboard(el));
  }, []);
  useLayoutEffect(readKeyboard);

  // Once in the drive with its link settled, the card slides away on its own;
  // not before the link, or it would go before it could say the link was
  // copied. The pointer on it and keyboard focus in it hold it, and so do a
  // question, a failed copy and a drag: it must not go mid-answer, before Try
  // again, or under the drag.
  const held = hovered || keyboardIn || asking !== null || copyFailed || dragging;
  const countdown = useAutoHide(card.id, view.settled, held);

  /** One card action at a time; Rust reports what went wrong on the card itself. */
  const run = (action: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    void action()
      .catch(() => undefined)
      .finally(() => setBusy(false));
  };
  const showInFolder = () => void showCapturePreviewInFolder().catch(() => undefined);
  const edit = () => run(editCapturePreview);
  const saveToDesktop = () =>
    run(() =>
      saveCapturePreviewToDesktop()
        .then((text) => ({ text, failed: false }))
        .catch((error: unknown) => ({ text: desktopFailureText(error), failed: true }))
        .then(setDesktopNote),
    );
  const copy = () => {
    if (copyFailed) setCopyResult(null);
    void copyCapturePreviewLink().then(
      () => setCopyResult({ failed: false }),
      () => setCopyResult({ failed: true }),
    );
  };

  const canEdit = actions.edit === true;
  const offered: (MoreMenuItem | false | undefined)[] = [
    canEdit && { icon: Pencil, label: "Edit screenshot", onSelect: edit },
    actions.reveal && { icon: FolderSearch, label: `Show in ${fileManagerLabel()}`, onSelect: () => run(revealCapturePreview) },
    actions.saveToDesktop && { icon: MonitorDown, label: "Save to Desktop", onSelect: saveToDesktop },
    actions.manageLink && { icon: Settings2, label: "Manage link", onSelect: () => run(manageCapturePreviewLink) },
    actions.manageLink && insightsAvailable && { icon: BarChart3, label: "View insights", onSelect: () => run(openCapturePreviewInsights) },
    actions.revokeLink && { icon: X, label: "Revoke link", onSelect: () => setAsking("revoke") },
  ];
  const moreItems = offered.filter((item): item is MoreMenuItem => !!item);
  const failure = card.status.state === "failed" ? card.status.message : null;

  return (
    <div
      ref={root}
      onFocus={readKeyboard}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setKeyboardIn(false);
      }}
    >
      <div className="mb-1.5 flex h-7 items-center gap-2 pl-0.5">
        <p className="min-w-0 flex-1 truncate text-[13px] font-semibold" {...tip("name", card.fileName)}>
          {card.fileName}
        </p>
        <button
          type="button"
          aria-label="Close"
          onClick={() => void dismissCapturePreview(card.id).catch(() => undefined)}
          className={`grid size-7 shrink-0 place-items-center rounded-full ${GLASS_BUTTON}`}
        >
          <X aria-hidden className="size-4" />
        </button>
      </div>

      <CardPicture
        card={card}
        pointed={pointed === "picture"}
        // A failed card's buttons say what can be done; its picture opens nothing.
        onOpen={view.failed ? null : canEdit ? edit : showInFolder}
        onDragging={setDragging}
      />

      <div className="mt-2 flex flex-col gap-1 px-0.5">
        <StatusLine card={card} view={view} tip={tip} />
        {asking ? (
          <QuestionText question={asking} />
        ) : (
          <SecondLine card={card} copyFailed={copyFailed} desktopNote={desktopNote} tip={tip} />
        )}
        {!view.done && !view.failed && <UploadBar percent={view.percent} />}
        {view.settled && <AutoHideBar countdown={countdown} />}
        {failure && !asking && (
          <p className={`line-clamp-1 text-[11.5px] leading-4 ${GLASS_MUTED}`} {...tip("failure", failure)}>
            {failure}
          </p>
        )}
      </div>

      <div className="relative mt-2 flex gap-1.5" data-testid="capture-actions">
        {asking ? (
          <QuestionAnswers
            question={asking}
            busy={busy}
            onKeep={() => setAsking(null)}
            onConfirm={() => {
              setAsking(null);
              run(asking === "discard" ? discardCapturePreview : revokeCapturePreviewLink);
            }}
          />
        ) : view.failed ? (
          <>
            {actions.upgrade && (
              <button type="button" onClick={() => run(upgradeFromCapturePreview)} className={PRIMARY_ACTION}>
                <Sparkles aria-hidden className="size-3.5 shrink-0" /> Upgrade
              </button>
            )}
            {actions.retry && (
              <button
                type="button"
                disabled={busy}
                onClick={() => run(retryCapturePreview)}
                className={actions.upgrade ? SECONDARY_ACTION : PRIMARY_ACTION}
              >
                {view.waiting ? (
                  // Nothing went wrong: Retry here only asks for the folder.
                  <>
                    <FolderPlus aria-hidden className="size-3.5 shrink-0" /> Choose folder
                  </>
                ) : (
                  <>
                    <RotateCw aria-hidden className="size-3.5 shrink-0" /> Retry
                  </>
                )}
              </button>
            )}
            {actions.discard &&
              (actions.upgrade && actions.retry ? (
                // Three text buttons do not fit on one line: Discard becomes an icon.
                <button
                  type="button"
                  disabled={busy}
                  aria-label="Discard"
                  {...tip("discard", "Discard")}
                  onClick={() => setAsking("discard")}
                  className={ICON_ACTION}
                >
                  <Trash2 aria-hidden className="size-4" />
                </button>
              ) : (
                <button type="button" disabled={busy} onClick={() => setAsking("discard")} className={SECONDARY_ACTION}>
                  <Trash2 aria-hidden className="size-3.5 shrink-0" /> Discard
                </button>
              ))}
            {!actions.retry && !actions.upgrade && (
              // The sync queue retries a synced capture on its own.
              <button type="button" onClick={showInFolder} className={PRIMARY_ACTION}>
                <FolderOpen aria-hidden className="size-3.5 shrink-0" /> Show in folder
              </button>
            )}
          </>
        ) : (
          <>
            {actions.upgrade ? (
              // Show in folder stays one click away on the picture.
              <button type="button" onClick={() => run(upgradeFromCapturePreview)} className={PRIMARY_ACTION}>
                <Sparkles aria-hidden className="size-3.5 shrink-0" /> Upgrade
              </button>
            ) : (
              <button type="button" onClick={showInFolder} className={PRIMARY_ACTION}>
                <FolderOpen aria-hidden className="size-3.5 shrink-0" /> Show in folder
              </button>
            )}
            {actions.mintLink ? (
              <button type="button" disabled={busy} onClick={() => run(mintCapturePreviewLink)} className={SECONDARY_ACTION}>
                {card.link.state === "broken" ? (
                  <>
                    <RotateCw aria-hidden className="size-3.5 shrink-0" /> Retry
                  </>
                ) : (
                  <>
                    <Link2 aria-hidden className="size-3.5 shrink-0" /> Create link
                  </>
                )}
              </button>
            ) : (
              <button type="button" disabled={!actions.copyLink} onClick={copy} className={SECONDARY_ACTION}>
                {copied ? (
                  <Check aria-hidden className="size-3.5 shrink-0" />
                ) : copyFailed ? (
                  <RotateCw aria-hidden className="size-3.5 shrink-0" />
                ) : (
                  <Link2 aria-hidden className="size-3.5 shrink-0" />
                )}
                {copied ? "Copied" : copyFailed ? "Try again" : "Copy link"}
              </button>
            )}
            {moreItems.length > 0 && (
              <MoreMenu items={moreItems} open={menuOpen} busy={busy} tip={tip} onOpen={setMenuOpen} />
            )}
          </>
        )}
      </div>

      {/* Not over an open More menu, which opens upward where it would go. */}
      {!menuOpen && tooltip}
    </div>
  );
}

/**
 * The card's picture: a click opens it (the editor for a screenshot, as
 * macOS's thumbnail opens Markup, else its folder), and dragging it drops the
 * capture's file into another app.
 */
function CardPicture({
  card,
  pointed,
  onOpen,
  onDragging,
}: {
  card: CapturePreviewCard;
  /** Rust's pointer is on the picture. */
  pointed: boolean;
  /** What a click does; null when there is nothing to open. */
  onOpen: (() => void) | null;
  onDragging: (dragging: boolean) => void;
}) {
  const { actions } = card;
  const canEdit = actions.edit === true;
  // Where the primary button went down, until it comes up.
  const pressAt = useRef<{ x: number; y: number } | null>(null);
  // The press moved far enough to be a drag: the click it ends in (if any
  // reaches the page) must not also open the picture.
  const pressDragged = useRef(false);

  // Dragging the picture out as a file. The webview's own drag would hand
  // other apps the picture's data: URL (a long string of text in a chat
  // app), so it never starts (`draggable={false}`, `dragstart` cancelled).
  // Instead a press that moves past the threshold asks Rust to start the
  // system's drag of the capture's file, while the button is still down:
  // AppKit then begins it from the real mouse event of this window. From
  // `dragstart` would be too late: WebKit has taken the press for its own
  // drag by then, and other apps refuse the drop.
  const noWebviewDrag = (e: DragEvent) => e.preventDefault();
  const press = (e: PointerEvent) => {
    pressDragged.current = false;
    pressAt.current = e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
  };
  const pressMove = (e: PointerEvent) => {
    const at = pressAt.current;
    if (!at || (e.buttons & 1) === 0) return;
    if (Math.hypot(e.clientX - at.x, e.clientY - at.y) < DRAG_THRESHOLD_PX) return;
    pressAt.current = null;
    pressDragged.current = true;
    if (!actions.dragOut) return;
    onDragging(true);
    void startCapturePreviewDrag().catch(() => onDragging(false));
  };
  const release = () => {
    pressAt.current = null;
  };
  const pictureClick = (e: MouseEvent) => {
    // A pointer's click (`detail` counts its presses; the keyboard's is 0)
    // after a drag is the drag's end, not a click.
    const afterDrag = pressDragged.current && e.detail > 0;
    pressDragged.current = false;
    if (afterDrag) {
      e.preventDefault();
      return;
    }
    onOpen?.();
  };

  return (
    <button
      type="button"
      onClick={pictureClick}
      onPointerDown={press}
      onPointerMove={pressMove}
      onPointerUp={release}
      onPointerCancel={release}
      onDragStart={noWebviewDrag}
      aria-label={canEdit ? `Edit ${card.fileName}` : `Show ${card.fileName} in its folder`}
      // Its hover face says what a click does; no tooltip repeats it.
      data-card-tip="picture"
      data-hover={pointed ? "true" : undefined}
      className={`group relative block aspect-[16/9] w-full overflow-hidden rounded-[9px] bg-white/5 ${GLASS_FOCUS}`}
    >
      {card.thumbnail ? (
        // A data: URL from Rust; next/image does not apply.
        <img src={card.thumbnail} alt="" draggable={false} className="size-full select-none object-cover" />
      ) : (
        <div className="grid size-full place-items-center text-white/40">
          <Video className="size-8" />
        </div>
      )}
      {card.kind === "recording" && (
        <span className="absolute bottom-1.5 left-1.5 flex items-center gap-1 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-medium">
          <Video className="size-3" /> Recording
        </span>
      )}
      {onOpen && (
        <span className="pointer-events-none absolute inset-0 grid place-items-center bg-black/0 opacity-0 transition duration-150 group-hover:bg-black/35 group-hover:opacity-100 group-data-[hover=true]:bg-black/35 group-data-[hover=true]:opacity-100 motion-reduce:transition-none">
          <span className="flex items-center gap-1.5 whitespace-nowrap rounded-full bg-black/70 px-3 py-1 text-[12px] font-medium">
            {canEdit ? (
              <>
                <Pencil className="size-3.5" /> Edit
              </>
            ) : (
              <>
                <FolderOpen className="size-3.5" /> Show in folder
              </>
            )}
          </span>
        </span>
      )}
    </button>
  );
}
