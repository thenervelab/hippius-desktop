"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import type { PPTXArchive, Presentation } from "pptx-viewer";

import { previewByteCap } from "@/app/lib/utils/filePreviewType";
import {
  inlineBlobImages,
  type BlobDataUriCache,
  type BlobLoader,
} from "@/app/lib/utils/preview/inlineBlobImages";
import {
  sanitizeDomTree,
  wrapSandboxedPreviewHtml,
  type PreviewLink,
} from "@/app/lib/utils/preview/sanitizeMarkup";
import { cn } from "@/lib/utils";

import PreviewLinks from "./PreviewLinks";
import PreviewPager from "./PreviewPager";
import { PreviewEmpty, PreviewError, PreviewLoading } from "./PreviewState";
import { PreviewPane } from "./PreviewSurface";
import { abortError, usePreviewResource } from "./usePreviewResource";

/**
 * Every slide is rendered in the filmstrip as well as the main view, so a deck
 * is bounded before anything is rendered. 300 slides is far beyond any real
 * deck and still finite for a generated one.
 */
const MAX_PREVIEW_SLIDES = 300;
/** LRU cap on cached rendered slide `srcDoc` strings so large decks stay bounded. */
export const MAX_CACHED_SLIDES = 24;
/** Window around the active slide mounted when `IntersectionObserver` is absent. */
const FALLBACK_VISIBLE_THUMBNAIL_RADIUS = 12;
const SLIDE_SANDBOX = "";

const STRICT_HEX_COLOR = /^#?[0-9a-fA-F]{3,8}$/;
const FONT_NAME_KEYS = new Set(["fontFamily", "font", "major", "minor"]);
const STRING_COLOR_KEYS = new Set([
  "color",
  "fill",
  "stroke",
  "highlight",
  "dark1",
  "dark2",
  "light1",
  "light2",
  "accent1",
  "accent2",
  "accent3",
  "accent4",
  "accent5",
  "accent6",
  "hlink",
  "folHlink",
]);
const ALLOWED_ALIGNS = new Set([
  "left",
  "center",
  "right",
  "justify",
  "start",
  "end",
  "top",
  "middle",
  "bottom",
]);
const POSITIVE_NUMBER_KEYS = new Set(["fontSize", "lineSpacing"]);

/**
 * Base slide frame styles: restore standard text metrics inside `<foreignObject>`
 * HTML and scale the SVG to fill the frame without scrollbars.
 */
const SLIDE_BASE_CSS = `
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: #ffffff;
    color: #000000;
    line-height: normal;
    font-family: Arial, Helvetica, sans-serif;
  }
  p { margin: 0; }
  a { cursor: pointer; }
  svg { display: block; width: 100%; height: 100%; }
`;

/** One slide, ready for its sandboxed frame. */
export interface RenderedSlide {
  srcDoc: string;
  /** The slide's external links, opened from the host (`PreviewLinks`). */
  links: PreviewLink[];
}

export interface PresentationPreviewData {
  slideCount: number;
  truncated: boolean;
  /** Slide width / height, so the stage keeps the deck's own aspect. */
  aspectRatio: number;
  notes: string[];
  renderSlide: (index: number) => Promise<RenderedSlide>;
  dispose: () => void;
}

/**
 * pptx-viewer creates slide DOM nodes on `window.document` and interpolates
 * presentation fields (`fontFamily`, `color.hex`, `align`, `fontSize`,
 * `lineSpacing`, etc.) directly into `style="…"` / `td.innerHTML` strings
 * before our off-DOM sanitiser runs. Each interpolated field in the parsed
 * model is therefore checked against its expected shape first (a colour is
 * hex, an alignment is a keyword, a size is a finite number), and a value
 * outside that shape is removed, so a field can never end the attribute or
 * element it is written into.
 */
export function scrubPresentationTree(value: unknown, seen = new Set<object>()): void {
  if (!value || typeof value !== "object" || seen.has(value)) return;
  seen.add(value);
  if (value instanceof Map) {
    for (const entry of value.values()) scrubPresentationTree(entry, seen);
    return;
  }
  if (Array.isArray(value)) {
    for (const entry of value) scrubPresentationTree(entry, seen);
    return;
  }
  const record = value as Record<string, unknown>;
  const hasHex = "hex" in record;
  for (const key of Object.keys(record)) {
    const entry = record[key];
    if (FONT_NAME_KEYS.has(key)) {
      if (typeof entry === "string") {
        record[key] = entry.replace(/[^\w\s.-]/g, "");
      } else if (entry !== undefined) {
        delete record[key];
      }
      continue;
    }
    if (key === "hex") {
      if (typeof entry === "string" && STRICT_HEX_COLOR.test(entry.trim())) {
        record[key] = entry.trim();
      } else {
        // Clear rather than delete so pptx-viewer's color helper never throws
        // on `color.hex.replace(...)` while interpolating zero untrusted chars.
        record[key] = "";
      }
      continue;
    }
    if (key === "alpha" && hasHex) {
      if (typeof entry !== "number" || !Number.isFinite(entry) || entry < 0 || entry > 1) {
        record[key] = 1;
      }
      continue;
    }
    if (STRING_COLOR_KEYS.has(key) && typeof entry === "string") {
      const trimmed = entry.trim();
      if (STRICT_HEX_COLOR.test(trimmed)) {
        record[key] = trimmed;
      } else {
        delete record[key];
      }
      continue;
    }
    if (key === "align" || key === "verticalAlign") {
      if (typeof entry === "string" && ALLOWED_ALIGNS.has(entry.toLowerCase())) {
        record[key] = entry.toLowerCase();
      } else {
        delete record[key];
      }
      continue;
    }
    if (POSITIVE_NUMBER_KEYS.has(key)) {
      if (typeof entry !== "number" || !Number.isFinite(entry) || entry <= 0) {
        delete record[key];
      }
      continue;
    }
    if (entry && typeof entry === "object") {
      scrubPresentationTree(entry, seen);
    }
  }
}

function revokeFontUrls(presentation: Presentation): void {
  if (!presentation.fonts || typeof URL?.revokeObjectURL !== "function") return;
  for (const font of presentation.fonts.values()) {
    if (font?.url) URL.revokeObjectURL(font.url);
  }
  presentation.fonts.clear();
}

/**
 * Office fonts ship on none of the three platforms by default (and on Linux
 * almost never), so every run gets a metric-compatible substitute and text
 * wraps close to the way PowerPoint wrapped it instead of overflowing.
 */
const METRIC_FALLBACKS: Record<string, string> = {
  calibri: "Carlito",
  cambria: "Caladea",
  arial: '"Liberation Sans"',
  helvetica: '"Liberation Sans"',
  "times new roman": '"Liberation Serif"',
  "courier new": '"Liberation Mono"',
  georgia: "Gelasio",
};

function withFontFallbacks(family: string): string {
  const primary = family.split(",")[0]?.trim().replace(/^["']|["']$/g, "") ?? "";
  if (!primary) return family;
  const lower = primary.toLowerCase();
  const mono = /courier|mono|consolas/.test(lower);
  const serif =
    !mono &&
    !/sans/.test(lower) &&
    /times|georgia|cambria|garamond|antiqua|palatino|serif/.test(lower);
  const generic = mono
    ? '"Liberation Mono", "Courier New", monospace'
    : serif
      ? '"Liberation Serif", "Times New Roman", serif'
      : '"Liberation Sans", Arial, Helvetica, sans-serif';
  return [`"${primary}"`, METRIC_FALLBACKS[lower], generic].filter(Boolean).join(", ");
}

function applyFontFallbacks(root: HTMLElement): void {
  for (const element of Array.from(
    root.querySelectorAll<HTMLElement>("[style*='font-family']"),
  )) {
    if (element.style.fontFamily) {
      element.style.fontFamily = withFontFallbacks(element.style.fontFamily);
    }
  }
}

export async function parsePresentation(
  bytes: Uint8Array,
  signal: AbortSignal,
  options?: { blobLoader?: BlobLoader },
): Promise<PresentationPreviewData> {
  // Loaded on demand — the renderer and its zip reader stay out of the main
  // bundle until someone opens a deck.
  const { extractPPTX, parsePPTX, renderSlideToElement } = await import("pptx-viewer");
  if (signal.aborted) throw abortError();

  let archive: PPTXArchive;
  try {
    archive = await extractPPTX(bytes);
  } catch {
    throw new Error("This PowerPoint file could not be opened.");
  }
  if (signal.aborted) {
    archive.cleanup();
    throw abortError();
  }

  // Intercept `archive.getBlobUrl` so media parts stay in an in-memory map
  // addressed by synthetic `blob:` URLs rather than real object URLs fetched
  // over `fetch("blob:...")` (which Tauri's `connect-src` CSP blocks).
  const blobMap = new Map<string, Blob>();
  const blobUrlByKey = new Map<string, string>();
  let nextBlobId = 0;
  // An explicit wrapper rather than `{ ...archive }`: a spread copies only own
  // properties, so the archive's prototype methods would be missing.
  const wrappedArchive: PPTXArchive = {
    files: archive.files,
    getText: (path) => archive.getText(path),
    getBytes: (path) => archive.getBytes(path),
    listFiles: () => archive.listFiles(),
    hasFile: (path) => archive.hasFile(path),
    cleanup: () => archive.cleanup(),
    getBlobUrl(path: string, mimeType: string): string | null {
      const key = `${path}\0${mimeType}`;
      const existing = blobUrlByKey.get(key);
      if (existing) return existing;
      const raw = archive.getBytes(path);
      if (!raw) return null;
      const copy = new Uint8Array(raw.byteLength);
      copy.set(raw);
      const url = `blob:hippius-pptx/${++nextBlobId}`;
      blobMap.set(url, new Blob([copy], { type: mimeType }));
      blobUrlByKey.set(key, url);
      return url;
    },
  };

  let presentation: Presentation;
  try {
    // Call `parsePPTX` directly instead of `loadPresentation` so pptx-viewer
    // never injects `<style id="pptx-embedded-fonts">` into the main
    // WebView's `document.head`.
    presentation = await parsePPTX(wrappedArchive);
  } catch {
    blobMap.clear();
    blobUrlByKey.clear();
    archive.cleanup();
    throw new Error("This PowerPoint file could not be opened.");
  }

  // Embedded font object URLs are never injected into the host document;
  // revoke them immediately so they are released.
  revokeFontUrls(presentation);

  if (signal.aborted) {
    blobMap.clear();
    blobUrlByKey.clear();
    archive.cleanup();
    throw abortError();
  }
  scrubPresentationTree(presentation);

  const loadArchiveBlob: BlobLoader =
    options?.blobLoader ??
    (async (url: string) => {
      const blob = blobMap.get(url);
      if (!blob) throw new Error(`Missing presentation media blob: ${url}`);
      return blob;
    });

  const { width, height } = presentation.slideSize;
  const rawAspect = width > 0 && height > 0 ? width / height : 16 / 9;
  const aspectRatio = Number.isFinite(rawAspect)
    ? Math.max(0.25, Math.min(4, rawAspect))
    : 16 / 9;
  const slideCount = Math.min(presentation.slides.length, MAX_PREVIEW_SLIDES);
  const blobCache: BlobDataUriCache = new Map();
  const slideCache = new Map<number, Promise<RenderedSlide>>();

  /**
   * Renders one slide. `complete` is false when an image could not be inlined
   * (a transient read failure), so the caller does not cache that render.
   */
  const buildSlide = async (
    index: number,
  ): Promise<{ slide: RenderedSlide; complete: boolean }> => {
    const offscreen = document.implementation.createHTMLDocument("");
    const container = offscreen.createElement("div");
    renderSlideToElement(presentation, index, container);

    const svg = container.querySelector("svg");
    if (svg) {
      svg.setAttribute("width", "100%");
      svg.setAttribute("height", "100%");
      svg.style.display = "block";
    }

    // Apply metric font fallbacks before `sanitizeDomTree` so the sanitiser is
    // the last DOM transformation before inlining images into `srcDoc`.
    applyFontFallbacks(container);
    const { links } = sanitizeDomTree(container, {
      allowBlobSubresources: true,
      stripStyleElements: true,
    });
    const complete = await inlineBlobImages(container, blobCache, loadArchiveBlob);

    const srcDoc = wrapSandboxedPreviewHtml({
      baseCss: SLIDE_BASE_CSS,
      bodyHtml: container.innerHTML,
    });
    return { slide: { srcDoc, links }, complete };
  };

  return {
    slideCount,
    truncated: presentation.slides.length > MAX_PREVIEW_SLIDES,
    aspectRatio,
    notes: presentation.slides
      .slice(0, slideCount)
      .map((slide) => slide.notes?.trim() ?? ""),
    renderSlide(index) {
      let cached = slideCache.get(index);
      if (cached) {
        // Refresh LRU recency.
        slideCache.delete(index);
        slideCache.set(index, cached);
        return cached;
      }
      const pending: Promise<RenderedSlide> = buildSlide(index).then(
        ({ slide, complete }) => {
          // Shown either way, but kept only when whole: the next visit
          // retries the missing image instead of keeping the gap.
          if (!complete && slideCache.get(index) === pending) slideCache.delete(index);
          return slide;
        },
        (error: unknown) => {
          if (slideCache.get(index) === pending) slideCache.delete(index);
          throw error;
        },
      );
      cached = pending;
      slideCache.set(index, cached);
      while (slideCache.size > MAX_CACHED_SLIDES) {
        const oldest = slideCache.keys().next().value;
        if (oldest === undefined) break;
        slideCache.delete(oldest);
      }
      return cached;
    },
    dispose: () => {
      slideCache.clear();
      blobCache.clear();
      blobMap.clear();
      blobUrlByKey.clear();
      revokeFontUrls(presentation);
      archive.cleanup();
    },
  };
}

/** Renders one slide inside a sandboxed iframe at the deck's aspect ratio. */
export function SlideCanvas({
  data,
  index,
  lazy = false,
  nearActive = true,
  onRendered,
  className,
  style,
}: {
  data: PresentationPreviewData;
  index: number;
  /** Defer mounting until near the filmstrip's viewport, and unmount when far away. */
  lazy?: boolean;
  /** Fallback visibility bound when `IntersectionObserver` is unavailable. */
  nearActive?: boolean;
  /** Called with each completed render (the stage reads the slide's links). */
  onRendered?: (slide: RenderedSlide) => void;
  className?: string;
  style?: CSSProperties;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(
    () => !lazy || (typeof IntersectionObserver === "undefined" && nearActive),
  );
  const [srcDoc, setSrcDoc] = useState<string | null>(null);

  useEffect(() => {
    if (!lazy) {
      setVisible(true);
      return;
    }
    const element = ref.current;
    if (!element) return;
    if (typeof IntersectionObserver === "undefined") {
      setVisible(nearActive);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const last = entries[entries.length - 1];
        if (last) setVisible(last.isIntersecting);
      },
      { root: element.closest("[data-slide-scroller]"), rootMargin: "100% 0px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [lazy, nearActive]);

  const onRenderedRef = useRef(onRendered);
  onRenderedRef.current = onRendered;

  useEffect(() => {
    // Clear first: a new deck (or slide) must not show the previous one's
    // slide while its own render is in flight, and an offscreen thumbnail
    // drops its iframe while keeping its aspect-ratio placeholder box.
    setSrcDoc(null);
    if (!visible) return;
    let cancelled = false;
    void data
      .renderSlide(index)
      .then((slide) => {
        if (cancelled) return;
        setSrcDoc(slide.srcDoc);
        onRenderedRef.current?.(slide);
      })
      .catch(() => {
        if (!cancelled) setSrcDoc(null);
      });
    return () => {
      cancelled = true;
    };
  }, [data, index, visible]);

  return (
    <div
      ref={ref}
      style={{ aspectRatio: `${data.aspectRatio}`, ...style }}
      className={cn("overflow-hidden bg-white", className)}
    >
      {/* Never focusable and never hit-tested: focus inside an opaque frame
          would swallow every viewer shortcut (Escape, arrows), and a slide
          has nothing to interact with — its links are listed by the host. */}
      {srcDoc ? (
        <iframe
          srcDoc={srcDoc}
          sandbox={SLIDE_SANDBOX}
          referrerPolicy="no-referrer"
          title={`Slide ${index + 1}`}
          tabIndex={-1}
          className="pointer-events-none block h-full w-full border-none bg-white"
        />
      ) : null}
    </div>
  );
}

const NO_LINKS: PreviewLink[] = [];

function disposePresentation(data: PresentationPreviewData): void {
  data.dispose();
}

/**
 * PPTX rendered as actual slides: a filmstrip of numbered thumbnails, the
 * current slide on a stage at the deck's own aspect ratio, a "n / total"
 * pager, keyboard navigation and the speaker notes. Each slide renders inside
 * a `sandbox=""` iframe so file-controlled markup never enters the main DOM.
 */
export default function PresentationPreview({
  localPath,
}: {
  localPath: string;
}) {
  const parse = useCallback(parsePresentation, []);
  const state = usePreviewResource(
    localPath,
    previewByteCap("presentation"),
    parse,
    { dispose: disposePresentation, format: "presentation" },
  );
  const [current, setCurrent] = useState(0);
  const [slideLinks, setSlideLinks] = useState<{
    data: PresentationPreviewData | null;
    index: number;
    links: PreviewLink[];
  }>({
    data: null,
    index: -1,
    links: [],
  });
  const stripRef = useRef<HTMLDivElement>(null);
  const data = state.status === "ready" ? state.data : null;

  useEffect(() => {
    setCurrent(0);
    setSlideLinks({ data: null, index: -1, links: [] });
  }, [data]);

  // Keep the active thumbnail in view when navigating with the pager or keys.
  useEffect(() => {
    stripRef.current
      ?.querySelector<HTMLElement>(`[data-slide-index="${current}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [current]);

  if (state.status === "loading") {
    return <PreviewLoading title="Opening presentation…" />;
  }
  if (state.status === "error") {
    return (
      <PreviewError
        title="Couldn't preview this presentation"
        description={state.message}
      />
    );
  }
  if (!data || data.slideCount === 0) {
    return <PreviewEmpty title="This presentation has no slides" />;
  }

  const goTo = (index: number) =>
    setCurrent(Math.max(0, Math.min(data.slideCount - 1, index)));
  const notes = data.notes[current];

  return (
    <PreviewPane>
      <div
        tabIndex={0}
        onKeyDown={(event) => {
          // Up/Down and PageUp/PageDown move slides. Left/Right are left alone
          // so the viewer's own prev/next file navigation still works.
          const handlers: Record<string, () => void> = {
            ArrowUp: () => goTo(current - 1),
            PageUp: () => goTo(current - 1),
            ArrowDown: () => goTo(current + 1),
            PageDown: () => goTo(current + 1),
            Home: () => goTo(0),
            End: () => goTo(data.slideCount - 1),
          };
          const handler = handlers[event.key];
          if (!handler) return;
          event.preventDefault();
          event.stopPropagation();
          handler();
        }}
        className="flex min-h-0 flex-1 gap-4 outline-none"
      >
        <div
          ref={stripRef}
          data-slide-scroller
          role="tablist"
          aria-label="Slides"
          className="hidden w-44 shrink-0 flex-col gap-3 overflow-y-auto px-1 pb-2 pt-1 lg:flex"
        >
          {Array.from({ length: data.slideCount }, (_, index) => (
            <button
              key={index}
              type="button"
              role="tab"
              aria-selected={index === current}
              aria-label={`Slide ${index + 1}`}
              data-slide-index={index}
              onClick={() => goTo(index)}
              className="flex shrink-0 scroll-my-1 items-start gap-2 text-left"
            >
              <span
                className={cn(
                  "w-4 shrink-0 pt-0.5 text-right text-[11px] font-medium tabular-nums",
                  index === current
                    ? "text-primary-50"
                    : "text-grey-50 dark:text-grey-light-300",
                )}
              >
                {index + 1}
              </span>
              <SlideCanvas
                data={data}
                index={index}
                lazy
                nearActive={Math.abs(index - current) <= FALLBACK_VISIBLE_THUMBNAIL_RADIUS}
                className={cn(
                  "w-full rounded-[3px] border border-grey-dark-100 shadow-[0_1px_3px_rgba(0,0,0,0.12)] dark:border-black-300",
                  index === current && "border-primary-50 ring-2 ring-primary-50",
                )}
              />
            </button>
          ))}
          {data.truncated ? (
            <p className="shrink-0 text-center text-[11px] text-grey-50 dark:text-grey-light-300">
              First {MAX_PREVIEW_SLIDES} slides only.
            </p>
          ) : null}
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-3">
          {/* `items-start` + the filmstrip's own `pt-1`: the current slide's
              top edge must line up with thumbnail 1's top edge. Centring the
              stage instead only looked right for a deck long enough to fill
              the filmstrip's height — a short deck floated the slide down to
              the middle while the thumbnails stayed at the top. `containerType:
              size` makes `cqh` the content-box height, so the padding is
              already excluded from the slide's own sizing. */}
          <div
            style={{ containerType: "size" }}
            className="relative flex min-h-0 flex-1 items-start justify-center pt-1"
          >
            {/* Shrink-wraps the slide so the pager sits at the slide's bottom
                edge rather than floating at the bottom of the empty stage. */}
            <div
              className="relative"
              style={{ width: `min(100%, calc(100cqh * ${data.aspectRatio}))` }}
            >
              <SlideCanvas
                key={current}
                data={data}
                index={current}
                onRendered={(slide) =>
                  setSlideLinks({ data, index: current, links: slide.links })
                }
                className="w-full rounded-[4px] shadow-[0_14px_31px_rgba(0,0,0,0.12)] animate-scale-in-95-0.4"
              />
              <div className="pointer-events-none absolute right-3 top-3 flex">
                <PreviewLinks
                  links={
                    slideLinks.data === data && slideLinks.index === current
                      ? slideLinks.links
                      : NO_LINKS
                  }
                />
              </div>
              <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
                <PreviewPager
                  page={current}
                  pageCount={data.slideCount}
                  onChange={goTo}
                  label="slide"
                />
              </div>
            </div>
          </div>
          {notes ? (
            <div className="max-h-32 shrink-0 overflow-y-auto rounded-[8px] border border-grey-dark-100 bg-white px-4 py-3 text-xs leading-5 text-grey-30 dark:border-black-300 dark:bg-black-primary-bg dark:text-grey-light-300">
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-grey-50 dark:text-grey-light-300">
                Speaker notes
              </p>
              <p className="whitespace-pre-wrap">{notes}</p>
            </div>
          ) : null}
        </div>
      </div>
    </PreviewPane>
  );
}
