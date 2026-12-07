"use client";

import { useCallback, useState } from "react";

import { previewByteCap } from "@/app/lib/utils/filePreviewType";
import {
  sanitizeSandboxedHtmlDocument,
  type PreviewLink,
} from "@/app/lib/utils/preview/sanitizeMarkup";
import { cn } from "@/lib/utils";

import PreviewLinks from "./PreviewLinks";
import { PreviewError, PreviewLoading } from "./PreviewState";
import { PreviewPane } from "./PreviewSurface";
import { decodePlainText } from "./PlainTextPreview";
import { usePreviewResource } from "./usePreviewResource";

/**
 * All sandbox restrictions on. Notably it grants neither `allow-scripts` (so
 * nothing in the document can execute, sanitised or not) nor
 * `allow-same-origin` (so the frame gets an opaque origin and can reach no
 * app storage, cookies or IPC), and top-level navigation stays blocked — the
 * main WebView is never navigated to the file.
 */
const HTML_PREVIEW_SANDBOX = "";

/**
 * Sanitise and inject the restrictive preview CSP in a single `DOMParser` pass.
 * Links come out of the page into the host's list (`PreviewLinks`): inside the
 * frame a followed link would navigate the frame itself to the remote page.
 */
function parseHtml(bytes: Uint8Array): { srcDoc: string; links: PreviewLink[] } {
  return sanitizeSandboxedHtmlDocument(decodePlainText(bytes));
}

/**
 * Isolated HTML frame body. Keyed by `localPath` so navigating to another HTML
 * file resets `frameReady` cleanly without an effect.
 *
 * Deliberately does NOT use `useFrameFocusReturn`: unlike `DocumentPreview`
 * (where the host div scrolls stacked pages), this iframe IS the scroll
 * container, so stealing focus on click would break keyboard scrolling
 * (`ArrowDown` / `PageDown` / `Space`) and scrollbar drags inside the page.
 * Viewer shortcuts work immediately on open and again whenever focus is in the
 * host chrome.
 */
function HtmlFrame({
  srcDoc,
  links,
  filename,
}: {
  srcDoc: string;
  links: PreviewLink[];
  filename: string;
}) {
  const [frameReady, setFrameReady] = useState(false);

  return (
    <PreviewPane>
      <div className="relative flex min-h-0 w-full flex-1 outline-none">
        <iframe
          srcDoc={srcDoc}
          sandbox={HTML_PREVIEW_SANDBOX}
          referrerPolicy="no-referrer"
          title={filename}
          onLoad={() => setFrameReady(true)}
          className={cn(
            "min-h-0 w-full flex-1 rounded-[8px] border-none bg-white transition-opacity",
            "shadow-[0_14px_31px_rgba(0,0,0,0.06),0_56px_56px_rgba(0,0,0,0.05)]",
            frameReady ? "opacity-100" : "opacity-0",
          )}
        />
        {!frameReady ? (
          <div className="absolute inset-0 flex">
            <PreviewLoading title="Loading HTML preview…" />
          </div>
        ) : null}
        <div className="pointer-events-none absolute right-3 top-3 flex">
          <PreviewLinks links={links} />
        </div>
      </div>
    </PreviewPane>
  );
}

/**
 * HTML rendered as an isolated document.
 *
 * Two independent layers, because this is the format most likely to be
 * hostile: the markup is sanitised (`sanitizeSandboxedHtmlDocument`) *and* it
 * is displayed in a fully restricted sandboxed frame via `srcdoc`. `srcdoc` is
 * used rather than a `blob:`/`asset:` URL so no navigable URL to the file's
 * content ever exists.
 */
export default function HtmlPreview({
  localPath,
  filename,
}: {
  localPath: string;
  filename: string;
}) {
  const parse = useCallback(parseHtml, []);
  const state = usePreviewResource(localPath, previewByteCap("html"), parse);

  if (state.status === "loading") {
    return <PreviewLoading title="Loading HTML preview…" />;
  }
  if (state.status === "error") {
    return (
      <PreviewError
        title="Couldn't preview this HTML file"
        description={state.message}
      />
    );
  }

  return (
    <HtmlFrame
      key={localPath}
      srcDoc={state.data.srcDoc}
      links={state.data.links}
      filename={filename}
    />
  );
}
