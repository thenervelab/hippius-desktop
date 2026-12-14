"use client";

/**
 * The Golden Hippo scratch card, in the card dialog's stage. Drag across the
 * foil to scratch it (a coin follows a mouse; touch works too), or press
 * Reveal. Once enough foil is gone the card asks to unwrap; the scratches
 * glow while the server answers, then the foil burns off and the card spins
 * to the hippo it returned. A click on the card (or Flip) turns it over to
 * the details. A gift opened before shows revealed, at rest.
 *
 * The card is WebGL (foil-card-3d.ts, three.js loaded with the dialog), or a
 * flat canvas where WebGL is missing (foil-card-2d.ts). With reduced motion
 * the reveal is still: no spin, burn or sparkle.
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { GOLDEN_HIPPO_COPY as C, type DialogView } from "@/lib/golden-hippo/card-view";
import { cn } from "@/lib/utils";

import { boardFrame, cardFonts, HIPPO, loadCardFonts, type CardWords } from "./foil-card-art";
import { createFoilCard2d } from "./foil-card-2d";
import { createFoilCard3d, systemReducesMotion, type FoilCardEngine } from "./foil-card-3d";
import { GH_CLASSES } from "./GoldenHippoAppUi";
import styles from "./golden-hippo.module.css";

/** Room under the card for the caption and the button, in pixels. */
const CAPTION_ROOM = 112;
/** Let the dialog open before the card's scene is built. */
const SCENE_DELAY_MS = 120;

type Phase = "cover" | "pending" | "revealing" | "landed";

export interface FoilCardProps {
  /** What follows the card's button in the space under the card (the prize step). */
  footer?: ReactNode;
  /** Room kept under the card, in pixels, for the caption, the button and the footer. */
  bottomRoom?: number;
  /** Full screen on the design board, as the design HTML draws it. */
  board?: boolean;
  /** On the board: what sits in the frame's top left (the eyebrow) and top right (close). */
  head?: ReactNode;
  corner?: ReactNode;
  view: DialogView;
  /** The player's email or name, for the back. */
  player: string | null;
  reducedMotion: boolean;
  /** Enough foil is gone, or Reveal: open the gift. */
  onUnwrap?: () => void;
  /** The reveal has landed. */
  onRevealed?: () => void;
  /** Draw the flat card even where WebGL works (an inline card, tests). */
  flat?: boolean;
}

/** What the card's faces say, from the view. */
export function cardWords(view: DialogView, player: string | null): CardWords {
  const d = view.details;
  const fields: Array<{ label: string; value: string; wide?: boolean }> = [];
  if (d) {
    if (player) fields.push({ label: C.backPlayer, value: player, wide: true });
    if (d.round) fields.push({ label: C.backRound, value: d.round });
    fields.push({ label: C.backPrize, value: d.prize });
    fields.push({ label: C.backStatus, value: d.status });
    if (d.unwrapped) fields.push({ label: C.backUnwrapped, value: d.unwrapped });
  }
  return {
    cover: { eyebrow: C.coverEyebrow, title: C.coverTitle, line: C.coverLine, foot: C.coverFoot },
    face:
      d && view.hippo
        ? { tierName: d.tierName, headline: view.hippo.headline, line: view.hippo.line, figure: d.figure }
        : null,
    back: d
      ? { fields, ring: `HIPPIUS · ${C.coverEyebrow} · ${d.tierName} · `, foot: d.foot, year: d.year }
      : null,
  };
}

const isDark = () => typeof document !== "undefined" && document.documentElement.classList.contains("dark");

const coarsePointer = () => {
  try {
    return window.matchMedia("(pointer: coarse)").matches;
  } catch {
    return false;
  }
};

export default function FoilCard({
  view,
  player,
  reducedMotion,
  onUnwrap,
  onRevealed,
  flat = false,
  footer,
  bottomRoom = CAPTION_ROOM,
  board = false,
  head,
  corner,
}: FoilCardProps) {
  const root = useRef<HTMLDivElement>(null);
  const [frame, setFrame] = useState<Frame | null>(null);
  useLayoutEffect(() => {
    const node = root.current;
    if (!board || !node) return;
    const measure = () => {
      const r = node.getBoundingClientRect();
      setFrame({ ...boardFrame(r.width, r.height), vw: r.width, vh: r.height });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [board]);
  const room = board ? bottomRoom + ((frame?.vw ?? 1024) < 600 ? 40 : 0) : bottomRoom;
  // The scene is made a moment after the first paint, once the board has measured itself.
  const roomRef = useRef(room);
  roomRef.current = room;
  const host = useRef<HTMLDivElement>(null);
  const coin = useRef<HTMLDivElement>(null);
  const engine = useRef<FoilCardEngine | null>(null);
  const [render, setRender] = useState<"3d" | "2d" | null>(null);
  const [landed, setLanded] = useState(view.face === "revealed");
  const [flipped, setFlipped] = useState(false);
  const revealedFor = useRef<string | null>(null);
  const callbacks = useRef({ onUnwrap, onRevealed });
  callbacks.current = { onUnwrap, onRevealed };
  const words = useMemo(() => cardWords(view, player), [view, player]);
  const wordsRef = useRef(words);
  wordsRef.current = words;
  const viewRef = useRef(view);
  viewRef.current = view;

  const pending = view.screen === "unwrapping" && !view.result;
  const revealing = view.screen === "unwrapping" && !!view.result && !landed;
  const phase: Phase = landed ? "landed" : revealing ? "revealing" : pending ? "pending" : "cover";
  const coverReady = view.face === "cover" && view.canUnwrap;

  // The card's scene: made once per stage, freed with it.
  useEffect(() => {
    const node = host.current;
    if (!node) return;
    let alive = true;
    let made: FoilCardEngine | null = null;
    let observer: ResizeObserver | null = null;
    const reduced = reducedMotion || systemReducesMotion();
    const first = viewRef.current;
    const opened = first.face === "revealed" && !!first.result;
    const fonts = cardFonts(node);
    const options = {
      host: node,
      cursor: coin.current,
      fonts,
      words: wordsRef.current,
      tier: opened ? first.result : null,
      bottom: room,
      board,
      reduced,
      dark: isDark(),
      opened,
      onTrigger: () => callbacks.current.onUnwrap?.(),
      onLanded: () => {
        setLanded(true);
        callbacks.current.onRevealed?.();
      },
      onFlip: (back: boolean) => setFlipped(back),
    };
    const attach = (created: FoilCardEngine) => {
      if (!alive) {
        created.dispose();
        return;
      }
      made = created;
      engine.current = created;
      setRender(created.kind);
      if (typeof ResizeObserver !== "undefined") {
        observer = new ResizeObserver(() => created.resize());
        observer.observe(node);
      }
    };
    const start = window.setTimeout(async () => {
      await loadCardFonts(fonts);
      if (!alive) return;
      const live = { ...options, words: wordsRef.current, bottom: roomRef.current };
      const three = flat ? null : await createFoilCard3d(live);
      if (!alive) {
        three?.dispose();
        return;
      }
      attach(three ?? createFoilCard2d(live));
    }, SCENE_DELAY_MS);
    return () => {
      alive = false;
      window.clearTimeout(start);
      observer?.disconnect();
      made?.dispose();
      engine.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- made once per stage; later changes go through the engine
  }, []);

  // What the foil allows.
  useEffect(() => {
    engine.current?.setMode(coverReady ? "cover" : pending ? "pending" : "rest");
  }, [render, coverReady, pending]);

  // The words follow the view (the hippo's, once the server has named it).
  useEffect(() => {
    engine.current?.setWords(words);
  }, [render, words]);

  // The server named the hippo: reveal it, once.
  useEffect(() => {
    const card = engine.current;
    if (!card || view.screen !== "unwrapping" || !view.result) return;
    const key = `${view.result}`;
    if (revealedFor.current === key) return;
    revealedFor.current = key;
    card.reveal(view.result);
  }, [render, view.screen, view.result]);

  // A failed unwrap: the foil grows back, ready to try again.
  const failed = view.screen === "error" && view.face === "cover";
  useEffect(() => {
    if (failed) engine.current?.settleBack();
  }, [failed]);

  // Sparkle follows the theme.
  useEffect(() => {
    if (typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(() => engine.current?.setDark(isDark()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);

  const canReveal = phase === "cover" && coverReady && !!render;
  const reveal = () => {
    if (!canReveal) return;
    callbacks.current.onUnwrap?.();
  };
  const flip = () => {
    if (!landed) return;
    const card = engine.current;
    if (card) card.flip();
    else setFlipped((f) => !f);
  };

  const flipHint = coarsePointer() ? C.tapToFlip : C.clickToFlip;
  // The headline celebrates first; the status and the next gift follow in the footer.
  const caption =
    phase === "landed" && view.hippo ? (
      <>
        <b>{view.hippo.headline}</b> {flipHint}
      </>
    ) : phase === "pending" || phase === "revealing" ? (
      C.unwrappingHint
    ) : (
      C.scratchHint
    );
  const back = words.back;

  return (
    <div
      ref={root}
      className={board ? styles.board : cn(styles.cardStage, GH_CLASSES.stage)}
      data-testid="golden-hippo-stage"
      data-face={view.face}
      data-phase={phase}
      data-result={view.result ?? ""}
      data-render={render ?? "loading"}
      data-flipped={flipped ? "true" : "false"}
      data-room={room}
    >
      {board && frame ? <BoardChrome frame={frame} /> : null}
      <div
        ref={host}
        className={styles.cardHost}
        role="img"
        aria-label={phase === "landed" ? (flipped ? C.cardBack : C.cardFront) : C.scratchHint}
      />
      <div ref={coin} className={styles.coin} aria-hidden />
      {board && frame && head ? (
        <div className={styles.boardHead} style={{ left: frame.x + 20, top: frame.y + 18 }}>
          {head}
        </div>
      ) : null}
      {board && frame && corner ? (
        <div className={styles.boardCorner} style={{ right: frame.vw - frame.x - frame.w + 14, top: frame.y + 14 }}>
          {corner}
        </div>
      ) : null}
      <div
        className={cn(styles.cardUi, board && styles.boardUi)}
        style={board && frame ? { top: frame.y + frame.h - room + 8, maxHeight: room - 16 } : board ? { visibility: "hidden" } : undefined}
      >
        <p className={cn(styles.caption, GH_CLASSES.caption)} aria-live="polite" data-testid="golden-hippo-caption">
          {caption}
        </p>
        {/* One button throughout, so focus stays on it from Reveal to Flip. */}
        <button
          type="button"
          className={cn(styles.cardButton, GH_CLASSES.cardButton, board && styles.keyboardOnly)}
          aria-pressed={phase === "landed" ? flipped : undefined}
          aria-disabled={phase === "landed" ? undefined : !canReveal || undefined}
          data-testid="golden-hippo-card-button"
          onClick={phase === "landed" ? flip : reveal}
        >
          {phase === "landed" ? C.flip : C.reveal}
        </button>
        {footer ? <div className={styles.cardFooter}>{footer}</div> : null}
      </div>
      {landed && back ? (
        <dl className="sr-only" data-testid="golden-hippo-details">
          {back.fields.map((field) => (
            <div key={field.label}>
              <dt>{field.label}</dt>
              <dd>{field.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
}

interface Frame {
  x: number;
  y: number;
  w: number;
  h: number;
  vw: number;
  vh: number;
}

const TICKS: Array<[left: boolean, top: boolean, w: number, h: number]> = [
  [true, true, 70, 1],
  [true, true, 1, 70],
  [false, true, 70, 1],
  [false, true, 1, 70],
  [true, false, 70, 1],
  [true, false, 1, 70],
  [false, false, 70, 1],
  [false, false, 1, 70],
];

/** The design board: guide lines across the screen, the hatched frame, its corner ticks and hippo badges. */
function BoardChrome({ frame }: { frame: Frame }) {
  const { x, y, w, h } = frame;
  return (
    <div aria-hidden className={styles.boardChrome}>
      <i className={styles.guide} style={{ left: 0, right: 0, top: y, height: 1 }} />
      <i className={styles.guide} style={{ left: 0, right: 0, top: y + h, height: 1 }} />
      <i className={styles.guide} style={{ top: 0, bottom: 0, left: x, width: 1 }} />
      <i className={styles.guide} style={{ top: 0, bottom: 0, left: x + w, width: 1 }} />
      <div className={styles.boardFrame} style={{ left: x, top: y, width: w, height: h }}>
        {TICKS.map(([left, top, tw, th], i) => (
          <i
            key={i}
            className={styles.tick}
            style={{
              [left ? "left" : "right"]: -1,
              [top ? "top" : "bottom"]: -1,
              width: tw,
              height: th,
            }}
          />
        ))}
        {[
          [0, 0],
          [100, 0],
          [0, 100],
          [100, 100],
        ].map(([l, t]) => (
          <span key={`${l}-${t}`} className={styles.badge} style={{ left: `${l}%`, top: `${t}%` }}>
            <svg viewBox="4 4 16 16">
              <path fill="currentColor" d={HIPPO} />
            </svg>
          </span>
        ))}
      </div>
    </div>
  );
}
