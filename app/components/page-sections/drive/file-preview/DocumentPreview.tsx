"use client";

import { useCallback, useState } from "react";

import { previewByteCap } from "@/app/lib/utils/filePreviewType";
import {
  sanitizeDomTree,
  wrapSandboxedPreviewHtml,
} from "@/app/lib/utils/preview/sanitizeMarkup";
import { cn } from "@/lib/utils";

import { PreviewError, PreviewLoading } from "./PreviewState";
import { PreviewPane } from "./PreviewSurface";
import { abortError, usePreviewResource } from "./usePreviewResource";

const PAGE_SELECTOR = "section.docx";
const DOCUMENT_SANDBOX = "";

/**
 * Base frame styles matching the viewer's centered paper presentation while
 * keeping document pages readable on narrow windows without horizontal bleed.
 */
const DOCUMENT_BASE_CSS = `
  html, body {
    margin: 0;
    padding: 16px;
    background: transparent;
    box-sizing: border-box;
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
    max-width: 100%;
    overflow-x: auto;
    margin-bottom: 16px !important;
    box-shadow: 0 2px 12px rgba(0, 0, 0, 0.14) !important;
  }
  .docx-wrapper > section.docx:last-child {
    margin-bottom: 0 !important;
  }
`;

interface RenderedDocument {
  srcDoc: string;
  pageCount: number;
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
  const pageCount = body.querySelectorAll(PAGE_SELECTOR).length;
  if (pageCount === 0) {
    throw new Error("This document has no previewable pages.");
  }

  sanitizeDomTree(styles, { hardenLinks: true });
  sanitizeDomTree(body, { hardenLinks: true });

  const srcDoc = wrapSandboxedPreviewHtml({
    baseCss: DOCUMENT_BASE_CSS,
    stylesHtml: styles.innerHTML,
    bodyHtml: body.innerHTML,
  });

  return { srcDoc, pageCount };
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
  const [loadedPath, setLoadedPath] = useState<string | null>(null);
  const frameReady = loadedPath === localPath;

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

  return (
    <PreviewPane>
      <div className="relative flex min-h-0 w-full flex-1">
        <iframe
          key={localPath}
          srcDoc={state.data.srcDoc}
          sandbox={DOCUMENT_SANDBOX}
          referrerPolicy="no-referrer"
          title="Document preview"
          data-page-count={state.data.pageCount}
          onLoad={() => setLoadedPath(localPath)}
          className={cn(
            "min-h-0 w-full flex-1 border-none bg-transparent transition-opacity",
            frameReady ? "opacity-100" : "opacity-0",
          )}
        />
        {!frameReady ? (
          <div className="absolute inset-0 flex">
            <PreviewLoading title="Opening document…" />
          </div>
        ) : null}
      </div>
    </PreviewPane>
  );
}
