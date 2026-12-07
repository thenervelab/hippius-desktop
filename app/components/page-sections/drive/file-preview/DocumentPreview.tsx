"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

import { previewByteCap } from "@/app/lib/utils/filePreviewType";
import {
  fitScale,
  layoutPages,
  pageAtScroll,
  readPageBoxes,
  type DocumentLayout,
} from "@/app/lib/utils/preview/documentLayout";
import {
  sanitizeDomTree,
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

/**
 * Base frame styles matching the viewer's centered paper presentation. The
 * frame is laid out at the widest page's natural width and scaled as a whole
 * by the host, so pages keep their real size here.
 */
const DOCUMENT_BASE_CSS = `
  html, body {
    margin: 0;
    background: transparent;
    box-sizing: border-box;
  }
  body {
    padding: ${FRAME_PADDING_PX}px;
  }
  *, *::before, *::after {
    box-sizing: border-box;
  }
  .docx-wrapper {
    background: transparent !important;
    padding: 0 !important;
    display: flex;
    flex-direction: column;
    align-items: center;
  }
  .docx-wrapper > section.docx {
    flex-shrink: 0;
    margin-bottom: ${PAGE_GAP_PX}px !important;
    box-shadow: 0 2px 12px rgba(0, 0, 0, 0.14) !important;
  }
  .docx-wrapper > section.docx:last-child {
    margin-bottom: 0 !important;
  }
`;

interface RenderedDocument {
  srcDoc: string;
  pageCount: number;
  layout: DocumentLayout;
  links: PreviewLink[];
}

/**
 * Render a DOCX off-DOM, sanitise both its generated `<style>` blocks and body
 * DOM, and wrap the result for a fully sandboxed `<iframe sandbox="" srcDoc>`.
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
  const pages = Array.from(body.querySelectorAll<HTMLElement>(PAGE_SELECTOR));
  if (pages.length === 0) {
    throw new Error("This document has no previewable pages.");
  }
  const layout = layoutPages(readPageBoxes(pages), {
    padding: FRAME_PADDING_PX,
    gap: PAGE_GAP_PX,
  });

  sanitizeDomTree(styles);
  const { links } = sanitizeDomTree(body);

  const srcDoc = wrapSandboxedPreviewHtml({
    baseCss: DOCUMENT_BASE_CSS,
    stylesHtml: styles.innerHTML,
    bodyHtml: body.innerHTML,
  });

  return { srcDoc, pageCount: pages.length, layout, links };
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
 * DOCX rendered as centred, paginated document pages inside an isolated
 * `sandbox=""` iframe so file-controlled styles and markup can never affect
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
 * The host, not the frame, scrolls: the frame is sized to the document's page
 * geometry and scaled to fit the window's width, which is what lets the host
 * show "page n / total", jump between pages, and keep keyboard focus (see
 * `useFrameFocusReturn`) while the frame stays script-free and opaque.
 */
function DocumentFrame({ document: rendered }: { document: RenderedDocument }) {
  const [frameReady, setFrameReady] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const viewport = useElementSize(scrollRef);
  const [page, setPage] = useState(0);

  useFrameFocusReturn(scrollRef);

  const { layout, pageCount } = rendered;
  const scale = fitScale(viewport.width, layout.frameWidth);
  // At least one viewport tall, so a document whose single page runs long
  // scrolls inside the frame instead of stopping at its paper height.
  const frameHeight = Math.max(layout.contentHeight, viewport.height / scale);
  const pageTops = layout.pageTops.map((top) => top * scale);

  const goToPage = (index: number) => {
    const target = Math.max(0, Math.min(pageCount - 1, index));
    setPage(target);
    scrollRef.current?.scrollTo?.({ top: pageTops[target] ?? 0, behavior: "smooth" });
  };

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
          className="relative mx-auto overflow-hidden"
          style={{ width: layout.frameWidth * scale, height: frameHeight * scale }}
        >
          <iframe
            srcDoc={rendered.srcDoc}
            sandbox={DOCUMENT_SANDBOX}
            referrerPolicy="no-referrer"
            title="Document preview"
            data-page-count={pageCount}
            onLoad={() => setFrameReady(true)}
            style={{
              width: layout.frameWidth,
              height: frameHeight,
              transform: scale < 1 ? `scale(${scale})` : undefined,
              transformOrigin: "0 0",
            }}
            className={cn(
              "absolute left-0 top-0 block border-none bg-transparent transition-opacity",
              frameReady ? "opacity-100" : "opacity-0",
            )}
          />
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
