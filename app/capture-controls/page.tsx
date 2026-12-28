"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { onTauriEvent } from "@/app/lib/utils/tauriListeners";
import { ChevronDown, ChevronUp, Mic, MicOff, Pause, Play, RotateCcw, Square, Trash2, Video, VideoOff, VolumeX, X } from "lucide-react";
import "@/app/lib/capture/floating-window.css";
import {
  DEVICE_LOST_EVENT,
  MICROPHONE_STATE_EVENT,
  PILL_COUNTDOWN_EVENT,
  cancelCapture,
  getCaptureCameraContext,
  getCaptureControlsContext,
  getCaptureControlsMenuSide,
  getCaptureMicrophoneState,
  getCaptureState,
  muteCaptureMicrophone,
  pauseCapture,
  restartCapture,
  resumeCapture,
  setCaptureControlsMenu,
  skipCaptureCountdown,
  stopCapture,
  toggleCaptureCamera,
  type CaptureCameraState,
  type CaptureDeviceLost,
  type CaptureMicrophoneState,
  type CapturePhase,
  type CapturePhaseEvent,
} from "@/app/lib/tauri/capture";
import { GLASS_BUTTON, GLASS_FOCUS, GLASS_PILL, GLASS_PRIMARY } from "@/app/lib/capture/glass";
import { mmss } from "@/app/lib/capture/time";
import { acceleratorKeys, isMacPlatform } from "@/app/lib/capture/shortcutLabel";
import { discardNeedsConfirm } from "./discard";
import { PillMenu, type PillMenuKind } from "./PillMenu";
import { usePillTips } from "./pillTips";

/**
 * Floating recording pill: time, microphone, camera, pause/resume, restart,
 * stop, discard.
 *
 * Mid-recording, where Rust offers them (`live_controls`: macOS has all,
 * Windows the camera ones, Linux none since its pill is filmed): the
 * microphone button mutes and unmutes (silence goes into the file), its
 * menu switches to another microphone, and the camera's menu switches the
 * camera and, for a bubble, its size. A menu grows the pill's window
 * (`capture_controls_menu`), which is left out of the recording like the
 * pill, so the menu is never in the video.
 *
 * The pill must not move while a menu opens or closes. On macOS Rust lays
 * this page out once with room for a menu above and below the pill
 * (`menuRoom`) and the window shows only the slice around the pill, so a
 * menu opening moves the window's edge over a page that never changes size.
 * Elsewhere the page is the window's size: the pill is anchored to the edge
 * that stays put (`capture_controls_menu_side`) BEFORE the window grows, and
 * stays anchored there until it has shrunk back. Drawn at the top of a
 * window that grew upward, it showed a menu's height higher for a moment.
 *
 * Rust owns the session; this page only mirrors `capture_state_changed` and
 * invokes pause/resume/restart/stop/cancel. Content-protected by the window builder so
 * it stays out of the recording, and draggable by its body
 * (`data-tauri-drag-region`). The same dark glass as the capture bar; the
 * menu bar carries a second Stop (tray title).
 *
 * Where the pill is filmed with the screen (Linux has no content
 * protection, Rust's `compact`), it stays a small dot and time until it is
 * pointed at or focused, and the first time ever it says so (Rust's
 * `filmedNote`). The tray menu and the shortcut stop a recording there too.
 *
 * Tooltips: the pill is never the key window, so on macOS its webview gets no
 * hover and a native `title` never shows. Rust watches the pointer and says
 * where it is on the pill's row; `usePillTips` finds the button there, lights
 * it (`data-hover`, in place of `:hover`) and has Rust show its tooltip in a
 * window over the pill (`capture-pill-tip`), out of the recording like the
 * pill. No button carries a native `title`, so two tooltips never show. Where
 * the pill is filmed (Linux) there are none: they would be filmed too.
 *
 * Escape does nothing here. The pill becomes the key window as soon as it is
 * clicked (Pause, say), so a stray Escape meant for another app landed here
 * and threw a recording away. Discarding is the trash button only, and past
 * a few seconds it asks first. Restart throws the take away too, so it asks
 * the same question.
 */

function isLive(phase: CapturePhase): phase is Extract<CapturePhase, { phase: "recording" | "paused" }> {
  return phase.phase === "recording" || phase.phase === "paused";
}

const PILL = `flex items-center rounded-full ${GLASS_PILL}`;
/**
 * Every state's root fills the page and centres what it shows, so the pill
 * sits in the middle of the page: where the window shows it, on macOS, the
 * page being taller than the window (`menuRoom`).
 */
const FILL = "fixed inset-0 flex items-center justify-center";
/** The pill's own row: the window's height when no menu is open (Rust's `CONTROLS_HEIGHT`). */
const PILL_ROW = "flex h-[60px] w-full shrink-0 items-center justify-center";
/** The small button beside the microphone and the camera that opens their menu. */
/**
 * Lit while Rust says the pointer is on it (`usePillTips`): `:hover` never
 * happens in a window that is not key.
 */
const POINTED = "data-[hover=true]:bg-white/10 data-[hover=true]:text-white";
const MENU_BUTTON = `grid h-7 w-4 place-items-center rounded-full ${GLASS_BUTTON} ${POINTED}`;
/** How long the one-time "filmed" line stays before the pill folds up. */
const NOTE_MS = 8000;
/** The grace before a pointed-at compact pill folds up again. */
const COLLAPSE_MS = 600;
const ICON_BUTTON = `grid size-7 place-items-center rounded-full ${GLASS_BUTTON} ${POINTED}`;

/** What the pill is asking before it throws the recording away. */
type Question = "discard" | "restart";

const QUESTION: Record<Question, { title: string; body: string; confirm: string }> = {
  discard: { title: "Discard this recording?", body: "Nothing will be saved.", confirm: "Discard" },
  restart: { title: "Restart this recording?", body: "What you recorded is thrown away.", confirm: "Restart" },
};

/**
 * What the pill says when one of its own actions did not go through: the
 * recording carries on as it was, so the line says that, and offers the
 * action again.
 */
type Failed = { message: string; retry: () => Promise<unknown> };

export default function CaptureControlsPage() {
  const [phase, setPhase] = useState<CapturePhase>({ phase: "idle" });
  const [busy, setBusy] = useState(false);
  const [camera, setCamera] = useState<CaptureCameraState | null>(null);
  const [confirming, setConfirming] = useState<Question | null>(null);
  // A sound source that went away mid-recording, in Rust's words; the
  // recording goes on without it.
  const [lost, setLost] = useState<CaptureDeviceLost | null>(null);
  // The recording's microphone (muted, which device, what may change), Rust's.
  const [mic, setMic] = useState<CaptureMicrophoneState | null>(null);
  // The open menu, and whether the window grew above the pill for it.
  const [menu, setMenu] = useState<PillMenuKind | null>(null);
  // The side the pill is anchored to: kept after a menu closes, so the pill
  // stays on the edge that does not move while the window shrinks back.
  const [menuAbove, setMenuAbove] = useState(true);
  // The room Rust keeps above and below the pill in this page (0: none, the
  // page grows with its window).
  const [menuRoom, setMenuRoom] = useState(0);
  // Where the page grows with its window: the window is (or is about to be)
  // taller than the pill, so the pill keeps to the anchored edge. Until then
  // the room on both sides is shared, which keeps the pill in the middle.
  const [holding, setHolding] = useState(false);
  const holdGen = useRef(0);
  const micMenuRef = useRef<HTMLButtonElement | null>(null);
  const cameraMenuRef = useRef<HTMLButtonElement | null>(null);
  // Seconds left before the recording begins, where it counts here (after
  // the desktop's own dialog on Wayland); null otherwise.
  const [countdown, setCountdown] = useState<number | null>(null);
  // Filmed here: small until pointed at or focused, and a one-time line.
  const [compact, setCompact] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [failed, setFailed] = useState<Failed | null>(null);
  const collapseTimer = useRef<number | null>(null);
  const keepRef = useRef<HTMLButtonElement | null>(null);
  // The button to give focus back to once the question is answered "keep".
  const focusBack = useRef<Question | null>(null);
  const trashRef = useRef<HTMLButtonElement | null>(null);
  const restartRef = useRef<HTMLButtonElement | null>(null);
  // Whether Rust shows tooltips here, and the shortcut Stop names (Rust's).
  const [tips, setTips] = useState(false);
  const [stopShortcut, setStopShortcut] = useState<string | null>(null);
  // The pill's row: Rust's pointer and the tooltip's box are measured from it.
  const rowRef = useRef<HTMLDivElement | null>(null);
  const { tipProps } = usePillTips(tips, rowRef);

  useEffect(() => {
    // Rust numbers every phase: an older one (a first read that answers
    // after an event) never puts a stale phase back.
    let seq = -1;
    const take = (p: CapturePhaseEvent) => {
      if (typeof p.seq === "number") {
        if (p.seq <= seq) return;
        seq = p.seq;
      }
      setPhase(p);
    };
    let heardCamera = false;
    let heardMic = false;
    void getCaptureMicrophoneState()
      .then((m) => !heardMic && setMic(m))
      .catch(() => undefined);
    void getCaptureState()
      .then(take)
      .catch(() => undefined);
    void getCaptureCameraContext()
      .then((c) => !heardCamera && setCamera(c))
      .catch(() => undefined);
    void getCaptureControlsContext()
      .then((c) => {
        setCompact(c.compact);
        setNote(c.filmedNote);
        setMenuRoom(c.menuRoom ?? 0);
        setTips(!!c.tips);
        setStopShortcut(c.stopShortcut ?? null);
      })
      .catch(() => undefined);
    const unlisteners = [
      onTauriEvent<CapturePhaseEvent>("capture_state_changed", (e) => take(e.payload)),
      onTauriEvent<CaptureCameraState>("capture_camera_state", (e) => {
        heardCamera = true;
        setCamera(e.payload);
      }),
      onTauriEvent<CaptureDeviceLost>(DEVICE_LOST_EVENT, (e) => setLost(e.payload)),
      onTauriEvent<CaptureMicrophoneState>(MICROPHONE_STATE_EVENT, (e) => {
        heardMic = true;
        setMic(e.payload);
      }),
      onTauriEvent<number | null>(PILL_COUNTDOWN_EVENT, (e) => setCountdown(e.payload)),
    ];
    return () => {
      for (const stop of unlisteners) stop();
    };
  }, []);

  const live = isLive(phase);
  // The one-time line goes by itself after a while; "Got it" sooner.
  useEffect(() => {
    if (!note || !live) return;
    const timer = window.setTimeout(() => setNote(null), NOTE_MS);
    return () => window.clearTimeout(timer);
  }, [note, live]);
  // A failure line goes by itself too, so the pill comes back.
  useEffect(() => {
    if (!failed || !live) return;
    const timer = window.setTimeout(() => setFailed(null), NOTE_MS);
    return () => window.clearTimeout(timer);
  }, [failed, live]);
  useEffect(() => {
    if (!live) setFailed(null);
  }, [live]);
  useEffect(
    () => () => {
      if (collapseTimer.current !== null) window.clearTimeout(collapseTimer.current);
    },
    [],
  );
  const expand = () => {
    if (collapseTimer.current !== null) window.clearTimeout(collapseTimer.current);
    collapseTimer.current = null;
    setExpanded(true);
  };
  // A short grace, so moving the pointer across a gap between buttons does
  // not fold the controls away under it.
  const collapseSoon = () => {
    if (collapseTimer.current !== null) window.clearTimeout(collapseTimer.current);
    collapseTimer.current = window.setTimeout(() => setExpanded(false), COLLAPSE_MS);
  };
  // The question goes when the recording ends some other way (the tray's Stop).
  useEffect(() => {
    if (!live) {
      setConfirming(null);
      setLost(null);
    }
  }, [live]);

  // Rust grows the window before the menu is drawn in it, and shrinks it
  // back once it is gone; the pill itself stays where it is. The anchor
  // (`menuAbove`) is left as it is on close, so the pill keeps to the edge
  // that does not move while the window shrinks, and let go only once it
  // has.
  const shrink = useCallback(() => {
    const gen = holdGen.current;
    void setCaptureControlsMenu(false)
      .catch(() => undefined)
      .finally(() => {
        if (holdGen.current === gen) setHolding(false);
      });
  }, []);
  const closeMenu = (refocus = false) => {
    const was = menu;
    setMenu(null);
    if (refocus) (was === "camera" ? cameraMenuRef : micMenuRef).current?.focus();
    shrink();
  };
  const openMenu = async (kind: PillMenuKind) => {
    if (menu === kind) return closeMenu();
    if (!menu) {
      holdGen.current += 1;
      // The page grows with the window here: anchor the pill to the edge
      // that stays put, and let that be drawn, before the window grows.
      if (menuRoom <= 0) {
        const side = await getCaptureControlsMenuSide().catch(() => null);
        flushSync(() => {
          if (side) setMenuAbove(side.above);
          setHolding(true);
        });
        await nextFrame();
      }
    }
    try {
      const placed = await setCaptureControlsMenu(true);
      setMenuAbove(placed.above);
      setMenu(kind);
    } catch {
      // No room was made: no menu.
      setHolding(false);
    }
  };
  // A menu goes with the recording (stopped from the tray, saved), and when
  // the user turns to another app: the grown window must not sit over it.
  const menuOpen = menu !== null;
  useEffect(() => {
    if (!menuOpen) return;
    const shut = () => {
      setMenu(null);
      shrink();
    };
    if (!live) {
      shut();
      return;
    }
    window.addEventListener("blur", shut);
    return () => window.removeEventListener("blur", shut);
  }, [live, menuOpen, shrink]);

  // Asking: Escape and "Keep recording" both mean no, and focus starts on
  // no. Answered no, focus goes back to the button that asked (it is drawn
  // again only once the question is gone).
  useEffect(() => {
    if (!confirming) {
      const back = focusBack.current;
      focusBack.current = null;
      if (back) (back === "restart" ? restartRef : trashRef).current?.focus();
      return;
    }
    keepRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      focusBack.current = confirming;
      setConfirming(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirming]);

  const run = async (action: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    try {
      await action();
    } catch {
      // Rust reports a failed stop or discard itself (card and notification).
    } finally {
      setBusy(false);
    }
  };

  /**
   * Pause, Resume and Mute: a refusal is said on the pill, with Try again,
   * rather than the button just doing nothing.
   */
  const attempt = async (action: () => Promise<unknown>, message: string) => {
    if (busy) return;
    setBusy(true);
    setFailed(null);
    try {
      await action();
    } catch {
      setFailed({ message, retry: action });
    } finally {
      setBusy(false);
    }
  };

  const starting = phase.phase === "capturing" && phase.kind === "recording";
  if (starting && countdown !== null) {
    return (
      <div className={FILL}>
        {/* The row the window shows, which Rust measures the pointer from. */}
        <div ref={rowRef} className={PILL_ROW}>
          <div data-tauri-drag-region className={`${PILL} gap-2 py-1.5 pl-3.5 pr-1.5`}>
            <span aria-hidden data-tauri-drag-region className="size-2.5 rounded-full bg-drive-danger-solid" />
            <span data-tauri-drag-region role="timer" aria-live="assertive" className="whitespace-nowrap text-sm">
              Recording in <span className="font-mono tabular-nums">{countdown}</span>
            </span>
            <button
              type="button"
              onClick={() => void skipCaptureCountdown().catch(() => undefined)}
              className={`h-7 shrink-0 rounded-full bg-white/10 px-2.5 text-[11.5px] font-medium ${GLASS_BUTTON}`}
            >
              Start now
            </button>
            <button
              type="button"
              disabled={busy}
              aria-label="Cancel recording"
              {...tipProps("cancel", { label: "Cancel recording" })}
              className={ICON_BUTTON}
              onClick={() => void run(cancelCapture)}
            >
              <X className="size-4" />
            </button>
          </div>
        </div>
      </div>
    );
  }
  if (starting || phase.phase === "finalizing") {
    return (
      <div className={FILL}>
        <div role="status" className={`${PILL} gap-3 px-4 py-2 text-sm`}>
          <span aria-hidden className="size-2 animate-pulse rounded-full bg-drive-accent motion-reduce:animate-none" />
          {starting ? "Starting recording…" : "Saving recording…"}
        </div>
      </div>
    );
  }

  if (!isLive(phase)) {
    return null;
  }

  if (confirming) {
    const question = QUESTION[confirming];
    return (
      <div className={FILL}>
        <div
          role="alertdialog"
          aria-labelledby="question-title"
          aria-describedby="question-body"
          className={`${PILL} max-w-full gap-1.5 py-1.5 pl-3 pr-1.5`}
        >
          {/* Sized for the pill's 380 pt window: the text column wraps before anything clips. */}
          <div className="min-w-0 flex-1 leading-tight">
            <p id="question-title" className="text-[11.5px] font-semibold">
              {question.title}
            </p>
            <p id="question-body" className="text-[11px] text-white/70">
              {question.body}
            </p>
          </div>
          <button
            ref={keepRef}
            type="button"
            onClick={() => {
              focusBack.current = confirming;
              setConfirming(null);
            }}
            className={`h-7 shrink-0 rounded-full bg-white/10 px-2 text-[11.5px] font-medium ${GLASS_BUTTON}`}
          >
            Keep recording
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setConfirming(null);
              void run(confirming === "restart" ? restartCapture : cancelCapture);
            }}
            className={`h-7 shrink-0 rounded-full bg-drive-danger-fill px-2.5 text-[11.5px] font-semibold text-white hover:bg-drive-danger-fill/90 disabled:opacity-40 ${GLASS_FOCUS}`}
          >
            {question.confirm}
          </button>
        </div>
      </div>
    );
  }

  /** Throw the take away (discard, or restart on the same selection), asking first past a few seconds. */
  const throwAway = (question: Question) => {
    if (menu) closeMenu();
    if (discardNeedsConfirm(phase.elapsedSecs)) {
      setConfirming(question);
    } else {
      void run(question === "restart" ? restartCapture : cancelCapture);
    }
  };

  if (failed) {
    return (
      <div className={FILL}>
        <div data-tauri-drag-region className={`${PILL} max-w-full gap-1.5 py-1.5 pl-3.5 pr-1.5`}>
          <p role="alert" data-tauri-drag-region className="min-w-0 flex-1 text-[11px] leading-tight text-white/80">
            {failed.message}
          </p>
          <button
            type="button"
            onClick={() => setFailed(null)}
            className={`h-7 shrink-0 rounded-full bg-white/10 px-2.5 text-[11.5px] font-medium ${GLASS_BUTTON}`}
          >
            OK
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void attempt(failed.retry, failed.message)}
            className={`h-7 shrink-0 rounded-full px-2.5 text-[11.5px] font-semibold ${GLASS_PRIMARY}`}
          >
            Try again
          </button>
        </div>
      </div>
    );
  }

  if (note) {
    return (
      <div className={FILL}>
        <div data-tauri-drag-region className={`${PILL} max-w-full gap-2 py-1.5 pl-3.5 pr-1.5`}>
          <span aria-hidden data-tauri-drag-region className="size-2.5 shrink-0 rounded-full bg-drive-danger-solid" />
          <p role="status" data-tauri-drag-region className="min-w-0 flex-1 text-[11px] leading-tight text-white/80">
            {note}
          </p>
          <button
            type="button"
            onClick={() => setNote(null)}
            className={`h-7 shrink-0 rounded-full bg-white/10 px-2.5 text-[11.5px] font-medium ${GLASS_BUTTON}`}
          >
            Got it
          </button>
        </div>
      </div>
    );
  }

  const paused = phase.phase === "paused";
  const collapsed = compact && !expanded && !busy;
  // Stop's tooltip names the shortcut that stops the recording, drawn as
  // Settings draws it ("⌥⇧⌘2" on a Mac, "Ctrl+Alt+Shift+2" elsewhere).
  const mac = isMacPlatform();
  const stopKeys = stopShortcut ? acceleratorKeys(stopShortcut, mac).join(mac ? "" : "+") : null;
  // Only a bubble can be hidden: the camera-only stage IS the recording.
  // `shape` goes null while hidden, so a hidden bubble is still a bubble here.
  const hasBubble = camera?.shape === "bubble" || camera?.hidden === true;
  const bubbleShown = camera?.shape === "bubble" && !camera.hidden;
  // What Rust offers mid-recording; nothing is decided here.
  const micLost = lost?.device === "microphone";
  const canMute = phase.microphone && !micLost && !!mic?.canMute;
  const micMenu = phase.microphone && !micLost && !!mic?.canSwitch;
  const cameraMenu = !!camera && (camera.switchFromPill || camera.resizeFromPill);
  const Chevron = menuAbove ? ChevronUp : ChevronDown;
  const menuPanel = menu && (
    <PillMenu kind={menu} microphone={mic} camera={camera} onMicrophone={setMic} onClose={closeMenu} />
  );

  // The room for a menu above and below the pill. Fixed (macOS): both are
  // always there, `menuRoom` tall, and the window shows the slice it needs.
  // Otherwise the anchored side takes whatever the window grew by, and the
  // pill keeps to the other edge.
  const slot = (above: boolean) => {
    const open = menu !== null && menuAbove === above;
    const fixed = menuRoom > 0;
    const size = fixed ? "shrink-0" : !holding || menuAbove === above ? "min-h-0 flex-1" : "hidden";
    return (
      <div
        data-menu-slot={above ? "above" : "below"}
        style={fixed ? { height: menuRoom } : undefined}
        className={`${size} flex flex-col ${above ? "justify-end" : "justify-start"}`}
      >
        {open && menuPanel}
      </div>
    );
  };

  return (
    <div
      data-anchor={menuRoom > 0 || !holding ? "middle" : menuAbove ? "bottom" : "top"}
      className="fixed inset-0 flex flex-col"
      // A click in the window's empty part, beside the menu, closes it.
      onPointerDown={(e) => {
        const target = e.target as HTMLElement;
        if (menu && (target === e.currentTarget || target.dataset.menuSlot)) closeMenu();
      }}
    >
      {slot(true)}
      <div ref={rowRef} className={PILL_ROW}>
        <div
          data-tauri-drag-region
          role="group"
          aria-label="Recording controls"
          // Compact: the controls open on pointing or on focus (Tab reaches the
          // group itself while they are folded away).
          tabIndex={collapsed ? 0 : undefined}
          onPointerEnter={compact ? expand : undefined}
          onPointerLeave={compact ? collapseSoon : undefined}
          onFocus={compact ? expand : undefined}
          onBlur={
            compact
              ? (e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) collapseSoon();
                }
              : undefined
          }
          className={`${PILL} gap-2 py-1.5 ${collapsed ? "px-3" : "pl-3.5 pr-1.5"} ${GLASS_FOCUS}`}
        >
          <span
            aria-hidden
            data-tauri-drag-region
            className={`size-2.5 rounded-full ${
              paused ? "bg-amber-400" : "animate-pulse bg-drive-danger-solid shadow-[0_0_0_3px_rgba(255,69,58,0.25)] motion-reduce:animate-none"
            }`}
          />
          {/* In a Free plan recording's last minute Rust sends the time left,
              shown in place of the time recorded. */}
          {phase.remainingSecs !== undefined ? (
            <span
              data-tauri-drag-region
              className="min-w-[3.25rem] whitespace-nowrap font-mono text-sm tabular-nums tracking-tight text-amber-300"
              role="timer"
              aria-label={`Recording time ${mmss(phase.elapsedSecs)}, ${mmss(phase.remainingSecs)} left${paused ? ", paused" : ""}`}
            >
              {mmss(phase.remainingSecs)}
              {/* Small, so the pill keeps to its window's width. */}
              <span className="ml-1 font-sans text-[11px] tracking-normal">left</span>
            </span>
          ) : (
            <span
              data-tauri-drag-region
              className="min-w-[3.25rem] font-mono text-sm tabular-nums tracking-tight"
              role="timer"
              aria-label={`Recording time ${mmss(phase.elapsedSecs)}${paused ? ", paused" : ""}`}
            >
              {mmss(phase.elapsedSecs)}
            </span>
          )}
          {phase.microphone &&
            (micLost ? (
              <MicOff
                className="size-3.5 text-amber-400"
                role="img"
                aria-label={lost?.message}
                {...tipProps("mic-lost", { label: lost?.message ?? "" })}
              />
            ) : canMute && !collapsed ? (
              <span className="flex items-center">
                <button
                  type="button"
                  disabled={busy}
                  aria-label={mic?.muted ? "Unmute microphone" : "Mute microphone"}
                  aria-pressed={!!mic?.muted}
                  {...tipProps("mute", { label: mic?.muted ? "Unmute microphone" : "Mute microphone" })}
                  className={ICON_BUTTON}
                  onClick={() =>
                    void attempt(
                      () => muteCaptureMicrophone(!mic?.muted).then(setMic),
                      mic?.muted
                        ? "Couldn't turn the microphone back on. It's still muted."
                        : "Couldn't mute the microphone. It's still recording sound.",
                    )
                  }
                >
                  {mic?.muted ? <MicOff className="size-4 text-drive-danger-solid" /> : <Mic className="size-4" />}
                </button>
                {micMenu && (
                  <button
                    ref={micMenuRef}
                    type="button"
                    disabled={busy}
                    aria-label="Choose a microphone"
                    aria-haspopup="menu"
                    aria-expanded={menu === "microphone"}
                    {...tipProps("mic-menu", { label: "Choose a microphone" })}
                    className={MENU_BUTTON}
                    onClick={() => void openMenu("microphone")}
                  >
                    <Chevron className="size-3" />
                  </button>
                )}
              </span>
            ) : mic?.muted ? (
              <MicOff
                className="size-3.5 text-drive-danger-solid"
                role="img"
                aria-label="Microphone muted"
                {...tipProps("mic", { label: "Microphone muted" })}
              />
            ) : (
              <Mic
                className="size-3.5 text-white/60"
                role="img"
                aria-label="Recording the microphone"
                {...tipProps("mic", { label: "Recording the microphone" })}
              />
            ))}
          {lost && lost.device !== "microphone" && (
            <VolumeX className="size-3.5 text-amber-400" role="img" aria-label={lost.message} {...tipProps("sound-lost", { label: lost.message })} />
          )}
          {/* Always mounted, so a screen reader hears the line when it arrives. */}
          <span role="status" className="sr-only">
            {lost?.message ?? ""}
          </span>

          {!collapsed && <div aria-hidden data-tauri-drag-region className="mx-1 h-4 w-px bg-white/15" />}

          <div hidden={collapsed} className={collapsed ? "hidden" : "flex items-center gap-1"}>
            {hasBubble && (
              <button
                type="button"
                disabled={busy}
                aria-label={bubbleShown ? "Hide camera" : "Show camera"}
                aria-pressed={bubbleShown}
                {...tipProps("camera", { label: bubbleShown ? "Hide camera" : "Show camera" })}
                className={ICON_BUTTON}
                onClick={() => void run(toggleCaptureCamera)}
              >
                {bubbleShown ? <Video className="size-4" /> : <VideoOff className="size-4 text-white/60" />}
              </button>
            )}
            {cameraMenu && (
              <button
                ref={cameraMenuRef}
                type="button"
                disabled={busy}
                aria-label="Camera options"
                aria-haspopup="menu"
                aria-expanded={menu === "camera"}
                {...tipProps("camera-menu", { label: "Camera options" })}
                className={hasBubble ? MENU_BUTTON : ICON_BUTTON}
                onClick={() => void openMenu("camera")}
              >
                {hasBubble ? <Chevron className="size-3" /> : <Video className="size-4" />}
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              aria-label={paused ? "Resume recording" : "Pause recording"}
              {...tipProps("pause", { label: paused ? "Resume recording" : "Pause recording" })}
              className={ICON_BUTTON}
              onClick={() =>
                void (paused
                  ? attempt(resumeCapture, "Couldn't resume the recording. It's still paused.")
                  : attempt(pauseCapture, "Couldn't pause the recording. It's still recording."))
              }
            >
              {paused ? <Play className="size-4 fill-current" /> : <Pause className="size-4" />}
            </button>
            <button
              ref={restartRef}
              type="button"
              disabled={busy}
              aria-label="Restart recording"
              {...tipProps("restart", { label: "Restart recording" })}
              className={ICON_BUTTON}
              onClick={() => throwAway("restart")}
            >
              <RotateCcw className="size-4" />
            </button>
            <button
              type="button"
              disabled={busy}
              aria-label="Stop recording"
              {...tipProps("stop", { label: "Stop recording", detail: stopKeys ? `Press ${stopKeys}` : undefined })}
              className={ICON_BUTTON}
              onClick={() => void run(stopCapture)}
            >
              <Square className="size-3.5 fill-current" />
            </button>
            <button
              ref={trashRef}
              type="button"
              disabled={busy}
              aria-label="Discard recording"
              {...tipProps("discard", { label: "Discard recording" })}
              className={ICON_BUTTON}
              onClick={() => throwAway("discard")}
            >
              <Trash2 className="size-4" />
            </button>
          </div>
        </div>
      </div>
      {slot(false)}
    </div>
  );
}

/** Wait until the browser has drawn the page as it is now. */
function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame !== "function") {
      setTimeout(resolve, 0);
      return;
    }
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}
