/**
 * The Golden Hippo foil card without WebGL: the same art on a flat canvas.
 * The foil scratches off, fades away on the reveal, the figure rolls up,
 * and a click turns the card over to its back. Where a canvas cannot draw
 * at all (tests), it still answers the stage: the Reveal button and the
 * landing work, nothing is drawn.
 */

import type { HippoKind } from "@/lib/golden-hippo/contract";

import {
  CARD_H,
  CARD_LOOKS,
  CARD_W,
  CH,
  CW,
  MYSTERY_LOOK,
  cardLayout,
  drawBack,
  drawCover,
  drawFace,
  drawWires,
  makeCanvas,
  type CardLook,
} from "./foil-card-art";
import { REVEAL_COVERAGE, type FoilCardEngine, type FoilCardOptions } from "./foil-card-3d";

const FADE_S = 0.45;
const ROLL_S = 1.2;
const FLIP_S = 0.45;

export function createFoilCard2d(o: FoilCardOptions): FoilCardEngine {
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none";
  o.host.appendChild(canvas);
  let g: CanvasRenderingContext2D | null = null;
  try {
    g = canvas.getContext("2d");
  } catch {
    g = null;
  }

  let words = o.words;
  let tier: HippoKind | null = o.tier;
  let look: CardLook = tier ? CARD_LOOKS[tier] : MYSTERY_LOOK;
  const faceC = makeCanvas(CW, CH);
  const backC = makeCanvas(CW, CH);
  const coverC = makeCanvas(CW, CH);
  const wireC = makeCanvas(CW, CH);
  const foil = makeCanvas(1, 1);
  const small = makeCanvas(96, 60);

  let mode: "cover" | "pending" | "rest" = "rest";
  let revealed = false;
  let landed = false;
  let triggered = false;
  let scratching = false;
  let last: [number, number] | null = null;
  let fade = 0;
  let roll = 1;
  let back = false;
  let flipT = 0;
  let disposed = false;
  let frame = 0;
  let lastFrame = 0;
  let scratchedOnce = false;
  let box = { x: 0, y: 0, w: 1, h: 1, dpr: 1 };
  const figure = () => words.face?.figure?.value ?? 0;

  const paintFace = () => drawFace(faceC, look, tier ? words.face : null, words.cover.eyebrow, o.fonts, figure() * easeOut(roll), 0);
  const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);

  /** The foil, at the card's size on screen: silver, the printing over it. */
  const paintFoil = () => {
    foil.width = Math.max(1, Math.round(box.w * box.dpr));
    foil.height = Math.max(1, Math.round(box.h * box.dpr));
    const f = foil.getContext("2d");
    if (!f) return;
    const grad = f.createLinearGradient(0, 0, foil.width, foil.height);
    grad.addColorStop(0, "#f3f4f7");
    grad.addColorStop(0.45, "#dfe3ea");
    grad.addColorStop(0.55, "#f7f8fb");
    grad.addColorStop(1, "#c9ced8");
    f.fillStyle = grad;
    f.fillRect(0, 0, foil.width, foil.height);
    f.drawImage(coverC, 0, 0, foil.width, foil.height);
  };

  const roundRect = (c: CanvasRenderingContext2D, w: number, h: number) => {
    c.beginPath();
    c.roundRect(0, 0, w, h, (0.15 / CARD_W) * w);
  };

  const drawPlate = (c: CanvasRenderingContext2D, w: number, h: number) => {
    const grad = c.createLinearGradient(0, h, w, 0);
    grad.addColorStop(0, look.pal[0]);
    grad.addColorStop(1, look.pal[1]);
    c.fillStyle = grad;
    c.fillRect(0, 0, w, h);
    const glow = c.createRadialGradient(w * 0.7, h * 0.34, 0, w * 0.7, h * 0.34, w * 0.6);
    glow.addColorStop(0, look.pal[2]);
    glow.addColorStop(1, "transparent");
    c.globalAlpha = 0.35;
    c.fillStyle = glow;
    c.fillRect(0, 0, w, h);
    c.globalAlpha = look.dark ? 0.12 : 0.22;
    c.drawImage(wireC, 0, 0, w, h);
    c.globalAlpha = 1;
    if (look.metal) drawPolish(c, w, h);
    c.drawImage(faceC, 0, 0, w, h);
  };

  /** A polished plate (silver): fine brushed lines and a bright diagonal band. */
  const drawPolish = (c: CanvasRenderingContext2D, w: number, h: number) => {
    c.save();
    c.globalAlpha = 0.05;
    c.fillStyle = "#ffffff";
    for (let y = 0; y < h; y += 2) {
      if ((y * 7919) % 5 < 2) c.fillRect(0, y, w, 1);
    }
    c.globalAlpha = 1;
    const band = c.createLinearGradient(w * 0.15, 0, w * 0.75, h);
    band.addColorStop(0.35, "rgba(255,255,255,0)");
    band.addColorStop(0.5, "rgba(255,255,255,.45)");
    band.addColorStop(0.65, "rgba(255,255,255,0)");
    c.fillStyle = band;
    c.fillRect(0, 0, w, h);
    c.restore();
  };

  const drawBackPlate = (c: CanvasRenderingContext2D, w: number, h: number) => {
    const grad = c.createLinearGradient(0, h, w, 0);
    grad.addColorStop(0, "#bdc4d1");
    grad.addColorStop(1, "#eef0f4");
    c.fillStyle = grad;
    c.fillRect(0, 0, w, h);
    c.drawImage(backC, 0, 0, w, h);
  };

  const render = () => {
    if (!g) return;
    const { x, y, w, h, dpr } = box;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    // The card turns over by squashing to an edge and opening on its other side.
    const squash = Math.abs(Math.cos(flipT * Math.PI));
    const showBack = flipT > 0.5;
    g.save();
    g.translate(x + w / 2, y + h / 2);
    g.scale(Math.max(0.02, squash), 1);
    g.translate(-w / 2, -h / 2);
    g.shadowColor = "rgba(13,31,90,.18)";
    g.shadowBlur = 24;
    g.shadowOffsetY = 10;
    roundRect(g, w, h);
    g.fillStyle = "#d3d8e0";
    g.fill();
    g.shadowColor = "transparent";
    g.clip();
    if (showBack) drawBackPlate(g, w, h);
    else {
      drawPlate(g, w, h);
      if (fade < 1) {
        g.globalAlpha = 1 - fade;
        g.drawImage(foil, 0, 0, w, h);
        g.globalAlpha = 1;
      }
    }
    g.restore();
  };

  const animating = () => (revealed && (fade < 1 || roll < 1)) || (back ? flipT < 1 : flipT > 0);
  const tick = (now: number) => {
    if (disposed) return;
    const dt = Math.min(0.05, lastFrame ? (now - lastFrame) / 1000 : 0.016);
    lastFrame = now;
    if (revealed && fade < 1) {
      fade = Math.min(1, fade + dt / FADE_S);
      if (fade >= 1 && !landed) {
        landed = true;
        o.onLanded();
      }
    } else if (revealed && roll < 1) {
      roll = Math.min(1, roll + dt / ROLL_S);
      paintFace();
    }
    const goal = back ? 1 : 0;
    if (flipT !== goal) flipT = goal > flipT ? Math.min(1, flipT + dt / FLIP_S) : Math.max(0, flipT - dt / FLIP_S);
    render();
    frame = animating() ? requestAnimationFrame(tick) : 0;
    if (!frame) lastFrame = 0;
  };
  const kick = () => {
    if (!frame && !disposed) frame = requestAnimationFrame(tick);
  };

  const resize = () => {
    const r = o.host.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(r.width * dpr));
    canvas.height = Math.max(1, Math.round(r.height * dpr));
    const lay = cardLayout(r.width, r.height, o.bottom, o.board);
    const w = lay.width;
    const h = (w * CARD_H) / CARD_W;
    box = { x: lay.cx - w / 2, y: lay.cy - h / 2, w, h, dpr };
    paintFoil();
    render();
  };

  const coverage = () => {
    const s = small.getContext("2d", { willReadFrequently: true });
    if (!s) return 0;
    s.clearRect(0, 0, 96, 60);
    s.drawImage(foil, 0, 0, 96, 60);
    const d = s.getImageData(0, 0, 96, 60).data;
    let gone = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] < 128) gone++;
    return gone / (96 * 60);
  };

  const local = (e: PointerEvent): [number, number] => {
    const r = canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const onCard = ([px, py]: [number, number]) =>
    px >= box.x && px <= box.x + box.w && py >= box.y && py <= box.y + box.h;
  const canScratch = () => mode === "cover" && !revealed && !triggered;

  const scratch = ([px, py]: [number, number]) => {
    const f = foil.getContext("2d");
    if (!f) return;
    const k = box.dpr;
    const x = (px - box.x) * k;
    const y = (py - box.y) * k;
    f.globalCompositeOperation = "destination-out";
    f.lineCap = "round";
    f.lineJoin = "round";
    f.lineWidth = Math.max(28, box.w * 0.11) * k;
    f.beginPath();
    f.moveTo(...(last ?? [x, y]));
    f.lineTo(x, y);
    f.stroke();
    f.globalCompositeOperation = "source-over";
    last = [x, y];
    render();
  };

  const cursor = o.cursor;
  const moveCursor = (e: PointerEvent, p: [number, number], on: boolean) => {
    if (!cursor) return;
    cursor.style.translate = `${p[0]}px ${p[1]}px`;
    cursor.classList.toggle("on", on && e.pointerType === "mouse");
  };
  const checkCover = () => {
    if (triggered || coverage() <= REVEAL_COVERAGE) return;
    triggered = true;
    scratching = false;
    cursor?.classList.remove("on", "down");
    o.onTrigger();
  };

  const onMove = (e: PointerEvent) => {
    const p = local(e);
    const over = canScratch() && onCard(p);
    moveCursor(e, p, over);
    canvas.style.cursor = over && e.pointerType === "mouse" ? "none" : landed && onCard(p) ? "pointer" : "default";
    if (scratching && over) scratch(p);
  };
  let downAt: [number, number] | null = null;
  const onDown = (e: PointerEvent) => {
    const p = local(e);
    if (revealed) {
      downAt = landed && onCard(p) ? p : null;
      return;
    }
    if (!canScratch() || !onCard(p)) return;
    e.preventDefault();
    scratching = true;
    last = null;
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // The pointer is already gone.
    }
    cursor?.classList.add("down");
    if (!scratchedOnce) {
      scratchedOnce = true;
      o.onScratch?.();
    }
    scratch(p);
  };
  const up = () => {
    scratching = false;
    last = null;
    cursor?.classList.remove("down");
  };
  const onUp = (e: PointerEvent) => {
    const p = local(e);
    if (downAt && Math.hypot(p[0] - downAt[0], p[1] - downAt[1]) < 8 && onCard(p)) doFlip();
    downAt = null;
    if (scratching) checkCover();
    up();
  };
  const onLeave = () => cursor?.classList.remove("on");
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointercancel", up);
  canvas.addEventListener("pointerleave", onLeave);

  const doFlip = (to?: boolean) => {
    if (!landed) return;
    const next = to === undefined ? !back : to;
    if (next === back) return;
    back = next;
    if (o.reduced) flipT = back ? 1 : 0;
    o.onFlip(back);
    kick();
    render();
  };

  drawWires(wireC);
  drawCover(coverC, words.cover, o.fonts);
  drawBack(backC, look, words.back, words.cover.eyebrow, o.fonts);
  if (o.opened && tier) {
    revealed = landed = true;
    fade = 1;
    roll = 1;
  }
  paintFace();
  resize();

  return {
    kind: "2d",
    canvas,
    setMode(next) {
      mode = next;
      if (next !== "cover") {
        scratching = false;
        cursor?.classList.remove("on", "down");
      }
    },
    setWords(next) {
      words = next;
      drawCover(coverC, words.cover, o.fonts);
      drawBack(backC, look, words.back, words.cover.eyebrow, o.fonts);
      paintFace();
      if (!revealed) paintFoil();
      render();
    },
    setDark() {
      // The flat card looks the same in both themes.
    },
    reveal(next) {
      if (revealed) return;
      tier = next;
      look = CARD_LOOKS[next];
      drawBack(backC, look, words.back, words.cover.eyebrow, o.fonts);
      revealed = true;
      scratching = false;
      cursor?.classList.remove("on", "down");
      if (o.reduced) {
        fade = 1;
        roll = 1;
        landed = true;
        paintFace();
        render();
        o.onLanded();
        return;
      }
      roll = 0;
      paintFace();
      kick();
    },
    settleBack() {
      if (revealed) return;
      triggered = false;
      last = null;
      paintFoil();
      render();
    },
    flip: doFlip,
    resize,
    dispose() {
      disposed = true;
      cancelAnimationFrame(frame);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", up);
      canvas.removeEventListener("pointerleave", onLeave);
      canvas.remove();
    },
  };
}
