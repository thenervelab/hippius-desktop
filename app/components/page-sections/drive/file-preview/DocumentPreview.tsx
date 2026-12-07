"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { HElement } from "docx-preview";

import { previewByteCap } from "@/app/lib/utils/filePreviewType";
import {
  MAX_PAGE_DIMENSION_PX,
  MIN_PAGE_DIMENSION_PX,
  cssLengthToPx,
  fitScale,
  layoutPages,
  pageAtScroll,
  readPageBoxes,
  type DocumentLayout,
  type PageBox,
} from "@/app/lib/utils/preview/documentLayout";
import {
  embeddedFontFaceLength,
  sanitizeDomTree,
  stripEmbeddedFontFaces,
  wrapSandboxedPreviewHtml,
  type PreviewLink,
} from "@/app/lib/utils/preview/sanitizeMarkup";
import { cn } from "@/lib/utils";

import PreviewLinks from "./PreviewLinks";
import PreviewPager from "./PreviewPager";
import { PreviewError, PreviewLoading } from "./PreviewState";
import { PreviewPane } from "./PreviewSurface";
import { useFrameFocusReturn } from "./useFrameFocusReturn";
import { abortError, usePreviewResource } from "./usePreviewResource";

const PAGE_SELECTOR = "section.docx";
const DOCUMENT_SANDBOX = "";
/** Frame padding and gap between pages; `layoutPages` must use the same. */
const FRAME_PADDING_PX = 16;
const PAGE_GAP_PX = 16;
/** Upper bound on pages rendered from a single DOCX, so memory stays bounded. */
const MAX_PREVIEW_PAGES = 500;
/**
 * Budget, in characters summed over every page's `srcDoc`, for embedded font
 * data. Each page frame carries its own copy of the document's styles (a
 * frame cannot share them: a `blob:` URL from the app does not load in an
 * opaque-origin frame, checked in Chromium and WebKit), so an embedded font
 * costs its size times the page count. Fonts past the budget are dropped and
 * their text falls back to system fonts.
 */
export const MAX_EMBEDDED_FONT_CHARS_ACROSS_PAGES = 24 * 1024 * 1024;
/** Page window kept mounted around the current page when `IntersectionObserver` is absent. */
const FALLBACK_VISIBLE_PAGE_RADIUS = 3;

/**
 * Base frame styles for one isolated DOCX page. Each page renders in its own
 * `sandbox=""` iframe sized to that page's natural paper box (scaled by the
 * host), so a long document never builds one giant compositor layer.
 * `overflow-y: auto` ensures a section whose content runs past its paper
 * `min-height` (e.g. a single-section document with no saved page breaks)
 * still scrolls cleanly instead of clipping content.
 */
const DOCUMENT_PAGE_BASE_CSS = `
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    background: #ffffff;
    box-sizing: border-box;
    overflow-x: hidden;
    overflow-y: auto;
  }
  *, *::before, *::after {
    box-sizing: border-box;
  }
  .docx-wrapper {
    background: transparent !important;
    padding: 0 !important;
    margin: 0 !important;
    display: flex;
    flex-direction: column;
    align-items: center;
  }
  .docx-wrapper > section.docx {
    flex-shrink: 0;
    margin: 0 !important;
    box-shadow: none !important;
  }
`;

/**
 * Node factory passed to `docx-preview`'s `options.h` so every element, text
 * node, fragment, and comment is created on the inert offscreen `Document`
 * rather than global `window.document`.
 */
export function createOffscreenH(doc: Document): (elem: HElement | Node | string) => Node {
  const create = (elem: HElement | Node | string): Node => {
    if (typeof elem === "string") return doc.createTextNode(elem);
    if (elem instanceof Node) {
      return elem.ownerDocument === doc ? elem : doc.importNode(elem, true);
    }
    const { ns, tagName, className, style, children, ...props } = elem;
    if (tagName === "#fragment") return doc.createDocumentFragment();
    if (tagName === "#comment") {
      const comment = typeof children?.[0] === "string" ? children[0] : "";
      return doc.createComment(comment);
    }
    const result = ns ? doc.createElementNS(ns, tagName) : doc.createElement(tagName);
    if (className) result.setAttribute("class", className);
    if (style) {
      if (typeof style === "string") {
        result.setAttribute("style", style);
      } else {
        Object.assign((result as HTMLElement).style, style);
      }
    }
    for (const [key, value] of Object.entries(props)) {
      if (value !== undefined) {
        (result as unknown as Record<string, unknown>)[key] = value;
      }
    }
    if (children) {
      for (const child of children) {
        if (child != null) result.appendChild(create(child));
      }
    }
    return result;
  };
  return create;
}

interface RenderedDocument {
  /** One sanitised `srcDoc` per `section.docx` page. */
  pages: string[];
  pageCount: number;
  truncated: boolean;
  layout: DocumentLayout;
  links: PreviewLink[];
}

/**
 * Render a DOCX off-DOM, sanitise both its generated `<style>` blocks and body
 * DOM, and split each `section.docx` page into its own `sandbox=""` `srcDoc`.
 * Untrusted document styles and markup never enter the main WebView DOM.
 */
async function parseDocument(
  bytes: Uint8Array,
  signal: AbortSignal,
): Promise<RenderedDocument> {
  // Loaded on demand so docx-preview and its JSZip dependency stay out of the
  // main bundle for the many sessions that never open a Word file.
  const { renderAsync } = await import("docx-preview");
  if (signal.aborted) throw abortError();

  const offscreen = document.implementation.createHTMLDocument("");
  const styles = offscreen.createElement("div");
  const body = offscreen.createElement("div");

  try {
    await renderAsync(bytes, body, styles, {
      breakPages: true,
      className: "docx",
      // `experimental` enables docx-preview's unfinished layout paths; leaving
      // it off keeps rendering to the parts it handles correctly.
      experimental: false,
      h: createOffscreenH(offscreen),
      ignoreFonts: false,
      ignoreHeight: false,
      ignoreLastRenderedPageBreak: false,
      ignoreWidth: false,
      inWrapper: true,
      // Alt chunks embed arbitrary foreign content (including HTML) inside the
      // document part; not rendering them keeps that out of the preview.
      renderAltChunks: false,
      renderChanges: true,
      renderComments: false,
      renderEndnotes: true,
      renderFooters: true,
      renderFootnotes: true,
      renderHeaders: true,
      // Inline images as `data:` URIs so they render cleanly inside an opaque
      // `sandbox=""` iframe across WKWebView, WebView2, and WebKitGTK.
      useBase64URL: true,
    });
  } catch {
    throw new Error("This Word document could not be opened.");
  }

  if (signal.aborted) throw abortError();
  const allPages = Array.from(body.querySelectorAll<HTMLElement>(PAGE_SELECTOR));
  if (allPages.length === 0) {
    throw new Error("This document has no previewable pages.");
  }
  const truncated = allPages.length > MAX_PREVIEW_PAGES;
  const pageElements = truncated ? allPages.slice(0, MAX_PREVIEW_PAGES) : allPages;

  const boxes = readPageBoxes(pageElements);
  // Clamp out-of-range inline dimensions on the section elements
  // themselves so the inner iframe DOM matches the clamped host frame size.
  pageElements.forEach((section, index) => {
    const rawW = cssLengthToPx(section.style.width);
    const rawH = cssLengthToPx(section.style.minHeight);
    if (rawW !== null && (rawW < MIN_PAGE_DIMENSION_PX || rawW > MAX_PAGE_DIMENSION_PX)) {
      section.style.width = `${boxes[index].width}px`;
    }
    if (rawH !== null && (rawH < MIN_PAGE_DIMENSION_PX || rawH > MAX_PAGE_DIMENSION_PX)) {
      section.style.minHeight = `${boxes[index].height}px`;
    }
  });

  const layout = layoutPages(boxes, {
    padding: FRAME_PADDING_PX,
    gap: PAGE_GAP_PX,
  });

  sanitizeDomTree(styles);
  const { links } = sanitizeDomTree(body);
  fitEmbeddedFontsToBudget(styles, pageElements.length);

  const stylesHtml = styles.innerHTML;
  const pages = pageElements.map((section) =>
    wrapSandboxedPreviewHtml({
      baseCss: DOCUMENT_PAGE_BASE_CSS,
      stylesHtml,
      bodyHtml: `<div class="docx-wrapper">${section.outerHTML}</div>`,
    }),
  );

  return { pages, pageCount: pages.length, truncated, layout, links };
}

/**
 * Keep embedded fonts (docx-preview emits one `<style>` per font file, in
 * document order) while their combined size times the page count fits
 * `MAX_EMBEDDED_FONT_CHARS_ACROSS_PAGES`; drop the rest.
 */
function fitEmbeddedFontsToBudget(styles: ParentNode, pageCount: number): void {
  let kept = 0;
  for (const style of Array.from(styles.querySelectorAll("style"))) {
    const css = style.textContent ?? "";
    const fontLength = embeddedFontFaceLength(css);
    if (fontLength === 0) continue;
    if ((kept + fontLength) * pageCount <= MAX_EMBEDDED_FONT_CHARS_ACROSS_PAGES) {
      kept += fontLength;
    } else {
      style.textContent = stripEmbeddedFontFaces(css);
    }
  }
}

/** The scroller's inner size, tracked so pages can be fitted to its width. */
function useElementSize(ref: RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () =>
      setSize((previous) =>
        previous.width === element.clientWidth && previous.height === element.clientHeight
          ? previous
          : { width: element.clientWidth, height: element.clientHeight },
      );
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

/**
 * One lazily-mounted sandboxed page frame. Keeps its exact scaled paper box
 * even while scrolled out of view, so jumping pages or scrolling never shifts
 * layout while far-off pages release their iframe compositor layers.
 */
function DocumentPageFrame({
  srcDoc,
  box,
  frameHeight,
  scale,
  pageIndex,
  pageCount,
  scrollerRef,
  eager,
  nearActive,
  onReady,
}: {
  srcDoc: string;
  box: PageBox;
  frameHeight: number;
  scale: number;
  pageIndex: number;
  pageCount: number;
  scrollerRef: RefObject<HTMLDivElement | null>;
  eager: boolean;
  nearActive: boolean;
  onReady?: () => void;
}) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(
    () => eager || (typeof IntersectionObserver === "undefined" && nearActive),
  );
  const [loaded, setLoaded] = useState(false);
  // Read by the observer callback, so the observer is not rebuilt on load.
  const loadedRef = useRef(false);

  const show = useCallback((next: boolean) => {
    setVisible(next);
    // An unmounted frame is recreated from scratch when it scrolls back into
    // view; it must fade in again on its own `load`, not appear blank.
    if (!next) {
      loadedRef.current = false;
      setLoaded(false);
    }
  }, []);

  // One observer per page for the frame's lifetime. Visibility comes from the
  // observer alone, so a change of current page does not rebuild it.
  useEffect(() => {
    const element = wrapperRef.current;
    if (!element || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        const last = entries[entries.length - 1];
        // The first page stays mounted until it has loaded once, so the
        // preview's loading state always ends.
        if (last) show(last.isIntersecting || (eager && !loadedRef.current));
      },
      { root: scrollerRef.current, rootMargin: "100% 0px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [eager, scrollerRef, show]);

  // Without `IntersectionObserver`, keep a window of pages around the current one.
  useEffect(() => {
    if (typeof IntersectionObserver !== "undefined") return;
    show(eager || nearActive);
  }, [eager, nearActive, show]);

  return (
    <div
      ref={wrapperRef}
      data-page-wrapper={pageIndex}
      className="relative mx-auto shrink-0 overflow-hidden bg-white shadow-[0_2px_12px_rgba(0,0,0,0.14)]"
      style={{ width: box.width * scale, height: frameHeight * scale }}
    >
      {visible ? (
        <iframe
          srcDoc={srcDoc}
          sandbox={DOCUMENT_SANDBOX}
          referrerPolicy="no-referrer"
          title={pageCount > 1 ? `Document page ${pageIndex + 1}` : "Document preview"}
          data-page-count={pageCount}
          data-page-index={pageIndex}
          onLoad={() => {
            loadedRef.current = true;
            setLoaded(true);
            onReady?.();
          }}
          style={{
            width: box.width,
            height: frameHeight,
            transform: scale < 1 ? `scale(${scale})` : undefined,
            transformOrigin: "0 0",
          }}
          className={cn(
            "absolute left-0 top-0 block border-none bg-white transition-opacity",
            loaded ? "opacity-100" : "opacity-0",
          )}
        />
      ) : null}
    </div>
  );
}

/**
 * DOCX rendered as centred, paginated document pages inside isolated per-page
 * `sandbox=""` iframes so file-controlled styles and markup can never affect
 * the main application window or make outbound requests.
 */
export default function DocumentPreview({ localPath }: { localPath: string }) {
  const parse = useCallback(parseDocument, []);
  const state = usePreviewResource(
    localPath,
    previewByteCap("document"),
    parse,
    { format: "document" },
  );

  if (state.status === "loading") {
    return <PreviewLoading title="Opening document…" />;
  }
  if (state.status === "error") {
    return (
      <PreviewError
        title="Couldn't preview this document"
        description={state.message}
      />
    );
  }
  // Keyed by path: a new document starts at its first page, scrolled to top.
  return <DocumentFrame key={localPath} document={state.data} />;
}

/**
 * The host scroller stacks one sandboxed iframe per page, sized to its clamped
 * paper geometry and scaled to fit the window's width. This lets the host show
 * "page n / total", jump between pages, avoid giant compositor layers on long
 * documents, and keep keyboard focus (see `useFrameFocusReturn`) while every
 * frame stays script-free and opaque.
 */
function DocumentFrame({ document: rendered }: { document: RenderedDocument }) {
  const [frameReady, setFrameReady] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const viewport = useElementSize(scrollRef);
  const [page, setPage] = useState(0);

  useFrameFocusReturn(scrollRef);

  const { layout, pageCount } = rendered;
  const scale = fitScale(viewport.width, layout.frameWidth);
  const pageTops = layout.pageTops.map((top) => top * scale);
  const scaledPadding = FRAME_PADDING_PX * scale;
  const scaledGap = PAGE_GAP_PX * scale;

  const goToPage = (index: number) => {
    const target = Math.max(0, Math.min(pageCount - 1, index));
    setPage(target);
    scrollRef.current?.scrollTo?.({ top: pageTops[target] ?? 0, behavior: "smooth" });
  };

  const handleFirstPageReady = useCallback(() => setFrameReady(true), []);

  return (
    <PreviewPane>
      <div
        ref={scrollRef}
        tabIndex={-1}
        data-testid="document-scroller"
        onScroll={(event) => {
          const element = event.currentTarget;
          setPage(
            pageAtScroll(
              pageTops,
              element.scrollTop,
              element.clientHeight,
              element.scrollHeight,
            ),
          );
        }}
        className="relative min-h-0 w-full flex-1 overflow-auto outline-none"
      >
        <div
          className="mx-auto flex flex-col items-center"
          style={{
            width: layout.frameWidth * scale,
            padding: scaledPadding,
            gap: scaledGap,
          }}
        >
          {rendered.pages.map((srcDoc, index) => {
            const box = layout.pages[index];
            // A single-section document (no Word page breaks saved) can run
            // taller than its paper `min-height`; sizing that single frame to
            // at least the viewport lets it scroll smoothly inside itself.
            const frameHeight =
              pageCount === 1 && viewport.height > 0
                ? Math.max(box.height, Math.max(0, viewport.height - scaledPadding * 2) / scale)
                : box.height;
            return (
              <DocumentPageFrame
                key={index}
                srcDoc={srcDoc}
                box={box}
                frameHeight={frameHeight}
                scale={scale}
                pageIndex={index}
                pageCount={pageCount}
                scrollerRef={scrollRef}
                eager={index === 0}
                nearActive={Math.abs(index - page) <= FALLBACK_VISIBLE_PAGE_RADIUS}
                onReady={index === 0 ? handleFirstPageReady : undefined}
              />
            );
          })}
          {rendered.truncated ? (
            <p className="text-center text-xs text-grey-50 dark:text-grey-light-300">
              First {MAX_PREVIEW_PAGES} pages only.
            </p>
          ) : null}
        </div>
      </div>
      {!frameReady ? (
        <div className="absolute inset-0 flex">
          <PreviewLoading title="Opening document…" />
        </div>
      ) : null}
      <div className="pointer-events-none absolute right-6 top-4 flex">
        <PreviewLinks links={rendered.links} />
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-7 flex justify-center">
        <PreviewPager page={page} pageCount={pageCount} onChange={goToPage} label="page" />
      </div>
    </PreviewPane>
  );
}
