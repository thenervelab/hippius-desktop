/**
 * The Golden Hippo foil card's art, drawn on canvases: the foil cover, the
 * circuit lines on the metal plate, the revealed face with its rolling
 * figure, and the brushed back with the details and the seal. The 3D card
 * (foil-card-3d.ts) uses them as textures; the flat fallback
 * (foil-card-2d.ts) draws them straight onto its canvas.
 *
 * Ported from the design team's scratch card. Sizes are in the art's own
 * 2048 by 1280 pixels (a 1.6 card), so the layout never depends on the
 * screen.
 */

import type { HippoKind } from "@/lib/golden-hippo/contract";

export const CW = 2048;
export const CH = 1280;
/** The scratch mask: white where the foil is scratched off. */
export const MASK_W = 1024;
export const MASK_H = 640;
/** The card's shape in the 3D scene: 3.2 by 2, rounded corners. */
export const CARD_W = 3.2;
export const CARD_H = 2;

/** The Hippius hippo in a 24 box (drawn from 4,4 to 20,20). */
export const HIPPO =
  "M10.5283 5.48685C11.4312 5.36426 11.927 6.62323 11.9261 7.35803C11.926 7.39392 11.9568 7.42184 11.9901 7.41485C13.1039 7.18165 14.4676 7.15281 15.5644 7.50184C15.6038 7.51435 15.6421 7.47644 15.636 7.43359C15.5778 7.02363 15.7707 6.57878 15.9713 6.24283C16.3465 5.61413 17.0237 5.49499 17.5683 5.83985C18.1365 6.19963 17.8806 7.48352 17.6203 7.93653C17.4457 8.24022 17.2738 8.38621 17.1876 8.45933C17.1541 8.48779 17.1336 8.50523 17.131 8.51661C17.1298 8.52187 17.1348 8.52576 17.1391 8.52871C20.4044 10.7607 20.2924 17.9902 15.0275 18.4805C14.9371 18.4761 14.8375 18.4786 14.7377 18.4812C14.7041 18.4821 14.6705 18.4829 14.6372 18.4835C14.5837 18.4845 14.5616 18.4162 14.6043 18.3822C14.6931 18.3116 14.7821 18.2452 14.8701 18.1796C15.2159 17.8882 15.3544 17.7259 15.5874 17.2713C15.8153 16.8268 15.6718 16.3929 15.5316 15.9692C15.5095 15.9025 15.4876 15.8361 15.4671 15.7699C15.4562 15.7347 15.3925 15.7501 15.3939 15.7871C15.4069 16.1333 15.3505 16.5018 15.1712 16.816C14.7736 17.5886 14.1249 18.0692 13.3323 18.3191C12.2581 18.6576 10.9153 18.4835 9.72364 18.425C8.73181 18.3764 7.71128 17.9175 6.76885 17.6352C6.43812 17.5379 6.31026 17.5181 6.20208 17.4586C6.06436 17.3829 5.95517 17.2503 5.84499 17.1379C5.80979 17.1021 5.83034 17.0391 5.87902 17.0336C6.17663 17.0005 6.5212 16.8982 6.82068 16.9177C7.03228 16.9316 7.25139 16.9659 7.46654 16.9996C8.24724 17.1218 9.02883 17.2547 9.81409 17.3391C10.298 17.3911 10.8201 17.4467 11.2983 17.4015C11.3697 17.3947 11.6201 17.3258 11.7176 17.2766C12.0993 17.0839 12.3606 16.9022 12.739 16.7015C12.9098 16.611 13.0806 16.5204 13.2521 16.4322C13.4951 16.3073 13.8394 16.2852 14.0538 16.1179C14.4997 15.7694 13.9999 14.9308 13.764 14.6491C13.583 14.4331 13.1261 14.4613 12.9177 14.6064C12.4337 14.9432 12.11 15.7054 11.7176 16.1407C11.575 16.2983 11.2439 16.5421 11.0489 16.628C10.5967 16.8271 9.78793 16.5622 9.39145 16.4839C9.35508 16.4767 9.31871 16.4695 9.28234 16.4624C8.40518 16.2812 7.53113 16.0394 6.64744 15.8929C6.17363 15.8144 5.59672 15.9463 5.11603 15.9489C5.09098 15.9491 5.06867 15.9321 5.06147 15.9068C4.87551 15.2533 4.59504 14.2452 4.67808 13.5755C4.75545 12.9516 5.30056 11.9188 5.88663 11.7464C6.40275 11.5946 6.94707 11.5082 7.47664 11.4202C7.70544 11.3822 8.56139 11.2615 8.49641 10.8778C8.46715 10.705 8.6135 10.5511 8.64004 10.5264C8.78282 10.3939 8.92931 10.2579 9.01834 10.131C9.09113 10.0272 9.15047 9.8868 9.21143 9.74256C9.29537 9.54397 9.38244 9.33801 9.51205 9.20996C9.85412 8.87205 10.2005 8.53185 10.5716 8.22931C10.6016 8.20487 10.5981 8.15555 10.566 8.13435C10.4026 8.02659 10.2522 7.87753 10.1809 7.79585C9.56111 7.12783 9.41771 5.67961 10.5283 5.48685ZM9.06695 12.32C8.36646 12.2209 6.93538 13.4597 7.96238 14.1535C8.03244 14.1996 8.08186 14.204 8.16018 14.1848C8.19858 14.1756 8.23652 14.1644 8.27386 14.1511C8.48192 14.0726 8.76232 13.9912 8.90396 13.8104C9.01399 13.6698 9.07383 13.4678 9.1541 13.2951C9.19183 13.214 9.28479 13.1819 9.36219 13.2208C9.38451 13.232 9.40584 13.244 9.43173 13.2603C9.46337 13.2802 9.50461 13.2618 9.51043 13.2235C9.57173 12.8195 9.53344 12.3861 9.06695 12.32ZM6.32352 13.8471C6.63374 13.476 6.61771 12.2704 5.94952 12.3578C5.60079 12.4442 5.1615 13.1355 5.17289 13.5141C5.18316 13.6473 5.39256 13.9373 5.53371 14.1191C5.58634 14.1869 5.74815 14.1363 5.82963 14.1191C5.97412 14.0887 6.23464 13.9534 6.32352 13.8471ZM14.4321 9.46102C14.3842 9.4697 14.3421 9.48241 14.2978 9.5036C14.0865 9.6047 12.2761 10.599 12.232 10.6579C12.2011 10.6989 12.1941 10.76 12.2023 10.81C12.2068 10.8365 12.2193 10.8548 12.2399 10.8708C12.3106 10.926 12.4903 10.9857 12.5926 11.0533C12.7576 11.1624 12.893 11.3186 13.0647 11.4152C13.9229 11.8463 15.5743 11.0845 15.1217 9.89237C15.0592 9.72759 14.5926 9.47979 14.4321 9.46102Z";

/** Lucide's gift, in its 24 box. */
const GIFT = [
  "M4 8h16a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z",
  "M12 8v13",
  "M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7",
  "M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5",
];

type RGB = readonly [number, number, number];

/** How a card looks: its plate, light, ink and seal colours. */
export interface CardLook {
  /** The plate's three colours: dark, mid, highlight. */
  pal: readonly [string, string, string];
  /** 1: the circuit lines are drawn darker than the plate (light plates). */
  dark: 0 | 1;
  /** 1: a polished metal plate (silver): brushed lines and a bright specular band sweeping across. */
  metal: 0 | 1;
  /** How strong the rays and sparkle are. */
  burst: number;
  /** The face's ink, "r,g,b". */
  ink: string;
  glow: string;
  rays: readonly [RGB, RGB];
  edge: RGB;
  accent: string;
  /** The seal's holo ring: hue, hue swing, saturation, lightness. */
  hue: readonly [number, number, number, number];
}

export const CARD_LOOKS: Record<HippoKind, CardLook> = {
  golden: {
    pal: ["#C8911B", "#EAB943", "#FFF1C4"],
    dark: 1,
    metal: 0,
    burst: 1,
    ink: "48,32,0",
    glow: "rgba(255,246,210,.5)",
    rays: [
      [0.93, 0.62, 0.1],
      [1, 0.9, 0.55],
    ],
    edge: [1, 0.72, 0.2],
    accent: "#B07A0C",
    hue: [40, 8, 92, 55],
  },
  silver: {
    pal: ["#949CA9", "#D4D9E1", "#FFFFFF"],
    dark: 1,
    metal: 1,
    burst: 0.7,
    ink: "26,31,42",
    glow: "rgba(255,255,255,.55)",
    rays: [
      [0.48, 0.53, 0.62],
      [0.88, 0.91, 0.97],
    ],
    edge: [0.75, 0.82, 0.95],
    accent: "#5B6472",
    hue: [215, 10, 14, 60],
  },
  standard: {
    pal: ["#3263D6", "#4A7DE6", "#C9DBFF"],
    dark: 0,
    metal: 0,
    burst: 0.45,
    ink: "255,255,255",
    glow: "rgba(0,10,60,.28)",
    rays: [
      [0.19, 0.4, 0.87],
      [0.75, 0.86, 1],
    ],
    edge: [0.35, 0.6, 1],
    accent: "#3167DD",
    hue: [222, 22, 85, 62],
  },
};

/**
 * Under the foil before the server names the hippo: a deep graphite plate
 * that gives nothing away. The plate turns to the hippo's colours as the
 * foil burns off.
 */
export const MYSTERY_LOOK: CardLook = {
  pal: ["#1E2433", "#2E3648", "#9AA6C2"],
  dark: 0,
  metal: 0,
  burst: 0.35,
  ink: "255,255,255",
  glow: "rgba(0,10,40,.3)",
  rays: [
    [0.42, 0.48, 0.62],
    [0.82, 0.86, 0.95],
  ],
  edge: [0.62, 0.7, 0.9],
  accent: "#3167DD",
  hue: [222, 12, 30, 60],
};

/** The number on the face: 365 DAYS, $10 USD, or days to the next gift. */
export interface CardFigure {
  value: number;
  /** Digits it is padded to, the padding drawn faint. */
  pad: number;
  prefix: string;
  unit: string;
  label: string;
}

/** What the face, cover and back say. */
export interface CardWords {
  cover: { eyebrow: string; title: string; line: string; foot: string };
  /** The revealed face, once the server has named the hippo. */
  face: {
    tierName: string;
    headline: string;
    line: string;
    figure: CardFigure | null;
  } | null;
  /** The back: label and value pairs; `wide` takes a whole row. */
  back: {
    fields: Array<{ label: string; value: string; wide?: boolean }>;
    ring: string;
    foot: string;
    year: string;
  } | null;
}

export interface CardFonts {
  sans: string;
  mono: string;
}

/** The app's Geist and Geist Mono, by the names the page loaded them under. */
export function cardFonts(el: Element | null = typeof document === "undefined" ? null : document.body): CardFonts {
  let sans = "";
  let mono = "";
  try {
    if (el) {
      const style = getComputedStyle(el);
      sans = style.getPropertyValue("--font-geist-sans").trim();
      mono = style.getPropertyValue("--font-geist-mono").trim();
    }
  } catch {
    // No styles to read: the fallbacks below.
  }
  return {
    sans: `${sans ? `${sans}, ` : ""}Geist, Helvetica, Arial, sans-serif`,
    mono: `${mono ? `${mono}, ` : ""}"Geist Mono", Menlo, monospace`,
  };
}

/** Waits (briefly) for the card's fonts, so the canvas text is drawn in them. */
export async function loadCardFonts(fonts: CardFonts): Promise<void> {
  if (typeof document === "undefined" || !document.fonts) return;
  const wanted = [
    `600 64px ${fonts.sans}`,
    `400 40px ${fonts.sans}`,
    `500 30px ${fonts.mono}`,
    `600 30px ${fonts.mono}`,
  ];
  const timeout = new Promise((resolve) => setTimeout(resolve, 1500));
  await Promise.race([Promise.all(wanted.map((f) => document.fonts.load(f))).catch(() => {}), timeout]);
}

export function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

let hippoPath: Path2D | null = null;
const hippo = () => (hippoPath ??= new Path2D(HIPPO));

type Ctx = CanvasRenderingContext2D;

function setSpacing(c: Ctx, px: number) {
  // Not in every browser's canvas yet; harmless where it is missing.
  (c as Ctx & { letterSpacing?: string }).letterSpacing = `${px}px`;
}

function logo(c: Ctx, x: number, y: number, s: number, col: string, fonts: CardFonts, word?: string) {
  c.save();
  c.translate(x, y);
  c.scale(s / 16, s / 16);
  c.translate(-4, -4);
  c.fillStyle = col;
  c.fill(hippo());
  c.restore();
  if (word) {
    c.fillStyle = col;
    c.font = `600 ${s * 0.62}px ${fonts.sans}`;
    c.textBaseline = "middle";
    c.fillText(word, x + s * 1.12, y + s * 0.52);
    c.textBaseline = "alphabetic";
  }
}

function mono(
  c: Ctx,
  fonts: CardFonts,
  t: string,
  x: number,
  y: number,
  size: number,
  col: string,
  align: Ctx["textAlign"] = "left",
  weight = 500,
) {
  c.font = `${weight} ${size}px ${fonts.mono}`;
  c.fillStyle = col;
  c.textAlign = align;
  c.textBaseline = "alphabetic";
  setSpacing(c, 2);
  c.fillText(t, x, y);
  setSpacing(c, 0);
  c.textAlign = "left";
}

/** A font string for a size. */
type FontAt = (size: number) => string;

/** Breaks `text` into at most `maxLines` lines that fit `maxW`, shrinking the font when it must. */
function fitLines(c: Ctx, text: string, maxW: number, size: number, minSize: number, maxLines: number, font: FontAt) {
  for (let s = size; s >= minSize; s -= 2) {
    c.font = font(s);
    const words = text.split(/\s+/);
    const lines: string[] = [];
    let line = "";
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (c.measureText(next).width <= maxW || !line) line = next;
      else {
        lines.push(line);
        line = word;
      }
    }
    if (line) lines.push(line);
    if (lines.length <= maxLines && lines.every((l) => c.measureText(l).width <= maxW)) return { lines, size: s };
  }
  c.font = font(minSize);
  return { lines: [ellipsize(c, text, maxW)], size: minSize };
}

function ellipsize(c: Ctx, text: string, maxW: number): string {
  if (c.measureText(text).width <= maxW) return text;
  let cut = text;
  while (cut.length > 1 && c.measureText(`${cut}…`).width > maxW) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

/** The foil's printing: the mark, the gift, and how to play. */
export function drawCover(canvas: HTMLCanvasElement, words: CardWords["cover"], fonts: CardFonts): void {
  const c = canvas.getContext("2d");
  if (!c) return;
  c.clearRect(0, 0, CW, CH);
  logo(c, 120, 112, 96, "#2A2F3A", fonts, "Hippius");
  mono(c, fonts, words.eyebrow, CW - 120, 160, 34, "rgba(42,47,58,.6)", "right");
  c.save();
  c.translate(CW / 2 - 66, 470);
  c.scale(5.5, 5.5);
  c.strokeStyle = "#2A2F3A";
  c.lineWidth = 1.6;
  c.lineCap = "round";
  c.lineJoin = "round";
  GIFT.forEach((p) => c.stroke(new Path2D(p)));
  c.restore();
  c.fillStyle = "rgba(42,47,58,.78)";
  c.font = `500 64px ${fonts.sans}`;
  c.textAlign = "center";
  c.fillText(words.title, CW / 2, 700);
  c.fillStyle = "rgba(42,47,58,.62)";
  c.font = `400 40px ${fonts.sans}`;
  c.fillText(words.line, CW / 2, 770);
  c.textAlign = "left";
  mono(c, fonts, words.foot, CW - 120, CH - 110, 32, "rgba(42,47,58,.5)", "right");
}

/** Blueprint line art on the plate: modules, connectors and wires, a baseline, a pixel mosaic at the foot. */
export function drawWires(canvas: HTMLCanvasElement): void {
  const c = canvas.getContext("2d");
  if (!c) return;
  c.clearRect(0, 0, CW, CH);
  c.strokeStyle = c.fillStyle = "#fff";
  c.lineCap = "round";
  c.lineJoin = "round";
  c.lineWidth = 3;
  const rr = (x: number, y: number, w: number, h: number, r: number) => {
    c.beginPath();
    c.roundRect(x, y, w, h, r);
    c.stroke();
  };
  const wire = (pts: Array<[number, number]>, r = 26) => {
    c.beginPath();
    c.moveTo(...pts[0]);
    for (let i = 1; i < pts.length - 1; i++) c.arcTo(...pts[i], ...pts[i + 1], r);
    c.lineTo(...pts[pts.length - 1]);
    c.stroke();
  };
  const dot = (x: number, y: number, r = 8) => {
    c.beginPath();
    c.arc(x, y, r, 0, 7);
    c.fill();
  };
  const cells = (x: number, y: number, w: number, h: number, nx: number, ny: number, r: number) => {
    rr(x, y, w, h, r);
    c.beginPath();
    for (let i = 1; i < nx; i++) {
      c.moveTo(x + (w * i) / nx, y);
      c.lineTo(x + (w * i) / nx, y + h);
    }
    for (let j = 1; j < ny; j++) {
      c.moveTo(x, y + (h * j) / ny);
      c.lineTo(x + w, y + (h * j) / ny);
    }
    c.stroke();
  };
  const BL = 770;
  c.beginPath();
  c.moveTo(0, BL);
  c.lineTo(CW, BL);
  c.stroke();
  // The top connector bar with three outputs.
  rr(280, 250, 220, 76, 10);
  c.beginPath();
  c.moveTo(300, 276);
  c.lineTo(480, 276);
  c.moveTo(300, 292);
  c.lineTo(480, 292);
  c.stroke();
  [330, 390, 450].forEach((x) => {
    dot(x, 326);
    c.beginPath();
    c.moveTo(x, 326);
    c.lineTo(x, 430);
    c.moveTo(x, 610);
    c.lineTo(x, BL);
    c.stroke();
  });
  wire([
    [500, 288],
    [640, 288],
    [640, 0],
  ]);
  // A 3 by 3 module, and three wires into the 3-cell connector.
  cells(300, 430, 180, 180, 3, 3, 10);
  wire(
    [
      [480, 466],
      [720, 466],
      [750, 520],
    ],
    22,
  );
  wire([
    [480, 520],
    [850, 520],
  ]);
  wire(
    [
      [480, 574],
      [740, 574],
      [750, 520],
    ],
    22,
  );
  cells(850, 488, 210, 66, 3, 1, 8);
  dot(905, 554, 7);
  dot(1005, 554, 7);
  wire([
    [1060, 520],
    [1560, 520],
    [1560, 0],
  ]);
  // Two modules hanging off the connector.
  c.beginPath();
  c.moveTo(905, 554);
  c.lineTo(905, 600);
  c.stroke();
  wire(
    [
      [1005, 554],
      [1005, 580],
      [1340, 580],
      [1340, 600],
    ],
    22,
  );
  (
    [
      [845, 600],
      [1280, 600],
    ] as const
  ).forEach(([x, y]) => {
    rr(x, y, 120, 160, 26);
    rr(x + 12, y + 12, 96, 136, 18);
    cells(x + 35, y + 34, 50, 92, 1, 3, 4);
    c.beginPath();
    c.moveTo(x + 60, y + 160);
    c.lineTo(x + 60, BL);
    c.stroke();
  });
  // Node pins.
  dot(570, 690, 9);
  c.beginPath();
  c.moveTo(570, 690);
  c.lineTo(570, BL);
  c.stroke();
  c.globalAlpha = 0.55;
  dot(170, 640, 9);
  c.beginPath();
  c.moveTo(0, 640);
  c.lineTo(300, 640);
  c.stroke();
  wire(
    [
      [0, 720],
      [120, 720],
      [170, 680],
    ],
    18,
  );
  c.globalAlpha = 1;
  // A pixel mosaic fading out of the bottom corners.
  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const mosaic = (ox: number, dir: number) => {
    for (let gx = 0; gx < 15; gx++) {
      for (let gy = 0; gy < 5; gy++) {
        const d = Math.hypot(gx / 14, ((4 - gy) / 4) * 0.6);
        if (rnd() > 1.15 - d * 1.1) continue;
        const x = dir > 0 ? ox + gx * 30 : ox - gx * 30 - 24;
        const y = CH - 30 * (5 - gy) + 4;
        c.globalAlpha = 0.35 + 0.55 * rnd();
        c.fillRect(x, y, 24, 24);
      }
    }
    c.globalAlpha = 1;
  };
  mosaic(0, 1);
  mosaic(CW, -1);
}

/**
 * The revealed face: the mark, the hippo's name, the headline and line, and
 * the figure rolling up to `value` (`blur` smears the digits while they roll).
 * With no words yet (the hippo is still unknown), only the mark.
 */
export function drawFace(
  canvas: HTMLCanvasElement,
  look: CardLook,
  face: CardWords["face"],
  eyebrow: string,
  fonts: CardFonts,
  value = 0,
  blur = 0,
): void {
  const c = canvas.getContext("2d");
  if (!c) return;
  const k = (a: number) => `rgba(${look.ink},${a})`;
  c.clearRect(0, 0, CW, CH);
  const white = look.ink === "255,255,255";
  c.shadowColor = look.glow;
  c.shadowBlur = white ? 18 : 8;
  logo(c, 120, 112, 96, k(1), fonts, "Hippius");
  const tags = face ? [eyebrow, face.tierName] : [eyebrow];
  tags.forEach((t, i) => mono(c, fonts, t, CW - 120, 164 + i * 52, 38, k(i === 1 ? 1 : 0.82), "right"));
  if (!face) {
    c.shadowBlur = 0;
    return;
  }

  const figure = face.figure;
  const R = CW - 120;
  const base = 1112;
  const textMax = figure ? 1180 : CW - 240;

  // The headline and line, bottom left.
  const sub = fitLines(c, face.line, textMax, 46, 34, 1, (s) => `400 ${s}px ${fonts.sans}`);
  const head = fitLines(c, face.headline, textMax, 78, 56, 2, (s) => `600 ${s}px ${fonts.sans}`);
  const headBase = 1040;
  c.save();
  c.shadowBlur = 0;
  c.fillStyle = "#4ADE80";
  c.beginPath();
  c.arc(132, headBase - 228 - (head.lines.length - 1) * head.size * 1.12, 15, 0, 7);
  c.fill();
  c.restore();
  c.fillStyle = k(1);
  c.font = `600 ${head.size}px ${fonts.sans}`;
  head.lines.forEach((line, i) =>
    c.fillText(line, 120, headBase - (head.lines.length - 1 - i) * head.size * 1.12),
  );
  c.fillStyle = k(0.82);
  c.font = `400 ${sub.size}px ${fonts.sans}`;
  c.fillText(sub.lines[0], 120, base);

  if (figure) {
    // The figure, bottom right: digits roll up, the padding faint.
    const n = figure.value;
    const v = Math.min(value, n);
    const iv = Math.floor(v + 1e-6);
    const f = Math.min(1, v - iv);
    const s = String(iv).padStart(figure.pad, "0");
    const lead = s.length - String(iv).length;
    c.font = `600 250px ${fonts.mono}`;
    const dw = c.measureText("0").width;
    let x = R;
    const hgt = 200;
    const L = CW - 760;
    c.save();
    c.beginPath();
    c.rect(L - 200, base - 192, R - L + 200, 200);
    c.clip();
    for (let i = s.length - 1; i >= 0; i--) {
      const isLast = i === s.length - 1;
      const roll = isLast && v < n ? f : 0;
      c.textAlign = "right";
      const nx = String((Number(s[i]) + 1) % 10);
      if (roll > 0 && blur > 0.05) {
        c.fillStyle = k(0.22 * blur);
        [-0.14, 0.14].forEach((o) => {
          c.fillText(s[i], x, base - (roll + o) * hgt);
          c.fillText(nx, x, base + (1 - roll - o) * hgt);
        });
      }
      c.fillStyle = k(i < lead ? 0.22 : 1);
      c.fillText(s[i], x, base - roll * hgt);
      if (roll > 0) c.fillText(nx, x, base + (1 - roll) * hgt);
      x -= dw;
    }
    c.restore();
    let left = x + 10;
    if (figure.prefix) {
      mono(c, fonts, figure.prefix, x - 8, base - 118, 110, k(0.8), "right", 600);
      c.font = `600 110px ${fonts.mono}`;
      left = x - 8 - c.measureText(figure.prefix).width;
    }
    // The label and unit share a line, flush with the figure's edges.
    c.font = `600 34px ${fonts.mono}`;
    setSpacing(c, 2);
    const need = c.measureText(figure.label).width + c.measureText(figure.unit).width + 48;
    setSpacing(c, 0);
    left = Math.min(left, R - need);
    mono(c, fonts, figure.label, left, base - 222, 34, k(0.85), "left", 600);
    mono(c, fonts, figure.unit, R - 2, base - 222, 34, k(0.85), "right", 600);
  }
  c.textAlign = "left";
  c.shadowBlur = 0;
}

/** The back: the gift's details in two columns, and a holo seal. */
export function drawBack(canvas: HTMLCanvasElement, look: CardLook, back: CardWords["back"], eyebrow: string, fonts: CardFonts): void {
  const c = canvas.getContext("2d");
  if (!c) return;
  const ink = "28,32,42";
  const k = (a: number) => `rgba(${ink},${a})`;
  c.clearRect(0, 0, CW, CH);
  if (!back) return;
  c.shadowColor = "rgba(255,255,255,.6)";
  c.shadowBlur = 6;
  logo(c, 120, 112, 96, k(1), fonts, "Hippius");
  mono(c, fonts, `${eyebrow} ${back.year}`.trim(), CW - 120, 175, 34, k(0.7), "right");

  // Fields: a wide one takes its own row, the rest pair up.
  const cx = 1620;
  const cy = 640;
  const R = 250;
  const colX = [120, 680];
  const rightEdge = cx - R - 50;
  let row = 0;
  let col = 0;
  for (const field of back.fields) {
    if (field.wide && col === 1) {
      row += 1;
      col = 0;
    }
    const x = colX[col];
    const y = 430 + row * 190;
    const maxW = field.wide ? rightEdge - x : col === 0 ? colX[1] - x - 40 : rightEdge - x;
    mono(c, fonts, field.label, x, y, 32, k(0.6));
    c.fillStyle = k(1);
    const fit = fitLines(c, field.value, maxW, 54, 38, 1, (s) => `600 ${s}px ${fonts.sans}`);
    c.font = `600 ${fit.size}px ${fonts.sans}`;
    c.fillText(fit.lines[0], x, y + 68);
    if (field.wide || col === 1) {
      row += 1;
      col = 0;
    } else {
      col = 1;
    }
  }

  // The seal: a holo burst, two rings with words between, the mark in the middle.
  c.shadowBlur = 0;
  for (let i = 0; i < 180; i++) {
    const a = (i / 180) * Math.PI * 2;
    c.strokeStyle = `hsla(${look.hue[0] + look.hue[1] * Math.sin(i * 0.21)},${look.hue[2]}%,${look.hue[3] + 10 * Math.sin(i * 0.5)}%,.9)`;
    c.lineWidth = 3;
    c.beginPath();
    const r2 = 150 + 12 * Math.sin(i * 1.7);
    c.moveTo(cx + Math.cos(a) * 80, cy + Math.sin(a) * 80);
    c.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
    c.stroke();
  }
  c.strokeStyle = k(0.55);
  c.lineWidth = 3;
  [R, R - 58].forEach((r) => {
    c.beginPath();
    c.arc(cx, cy, r, 0, 7);
    c.stroke();
  });
  const ring = back.ring.split("");
  c.font = `500 30px ${fonts.mono}`;
  c.fillStyle = k(0.8);
  c.textAlign = "center";
  ring.forEach((ch, i) => {
    const a = (i / ring.length) * Math.PI * 2 - Math.PI / 2;
    c.save();
    c.translate(cx + Math.cos(a) * (R - 29), cy + Math.sin(a) * (R - 29));
    c.rotate(a + Math.PI / 2);
    c.fillText(ch, 0, 10);
    c.restore();
  });
  c.textAlign = "left";
  c.beginPath();
  c.arc(cx, cy, 70, 0, 7);
  c.fillStyle = "#fff";
  c.fill();
  logo(c, cx - 46, cy - 46, 92, look.accent, fonts);
  c.fillStyle = k(0.6);
  const foot = fitLines(c, back.foot, CW - 240, 34, 26, 1, (s) => `400 ${s}px ${fonts.sans}`);
  c.font = `400 ${foot.size}px ${fonts.sans}`;
  c.fillText(foot.lines[0], 120, CH - 110);
}

/**
 * Where the card sits on a stage `w` by `h` pixels, with `bottom` pixels kept
 * clear under it for the caption: its width and its centre.
 */
/**
 * The design board's frame inside a full-screen host, as the design HTML lays
 * it out: wide margins on a desktop, 14px on a phone, never taller than the
 * screen allows.
 */
export function boardFrame(w: number, h: number): { x: number; y: number; w: number; h: number } {
  const small = w < 600;
  const m = small ? 14 : Math.max(40, w * 0.06);
  const fw = Math.min(1270, w - 2 * m);
  const fh = Math.min(h - 2 * (small ? 14 : 48), Math.max(fw * 0.62, small ? 600 : 520));
  return { x: (w - fw) / 2, y: (h - fh) / 2, w: fw, h: fh };
}

/**
 * Where the card sits. On the board (`board`), centred in the frame above the
 * room kept for the words under it, as wide as the design HTML makes it.
 */
export function cardLayout(
  w: number,
  h: number,
  bottom: number,
  board = false,
): { width: number; cx: number; cy: number } {
  if (board) {
    const f = boardFrame(w, h);
    const avail = Math.max(80, f.h - bottom);
    const width = Math.max(120, Math.min(f.w * (w < 600 ? 0.86 : 0.5), 640, avail * 0.8 * (CARD_W / CARD_H)));
    return { width, cx: f.x + f.w / 2, cy: f.y + avail / 2 + 8 };
  }
  const avail = Math.max(80, h - bottom);
  const width = Math.max(120, Math.min(w * (w < 600 ? 0.9 : 0.62), 640, avail * 0.8 * (CARD_W / CARD_H)));
  return { width, cx: w / 2, cy: avail / 2 + 6 };
}
