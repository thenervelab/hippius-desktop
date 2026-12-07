/**
 * Sanitisers and sandboxed document wrappers for untrusted markup rendered by
 * the file viewer (HTML, SVG, DOCX, and PPTX).
 *
 * All four are **untrusted documents**, not data. A synced or shared file can
 * carry script, event handlers, global CSS rules, embedded frames and remote
 * subresources. Each renderer isolates untrusted markup in a restricted frame
 * (`<iframe sandbox="" srcDoc>` with a restrictive `<meta>` CSP, or an inert
 * `<img>` for SVG), and this module provides the independent sanitisation layer
 * before any markup reaches the frame.
 *
 * Pure and DOM-only (no network, no eval), so every rule below is directly
 * unit-testable.
 */

/**
 * Elements removed outright.
 *
 * Three reasons, in order: they execute or animate (`script`, `animate`,
 * `set`), they load or embed a separate document/resource (`iframe`, `object`,
 * `embed`, `frame`, `applet`, `portal`, `feimage`, `template`), or they
 * re-point the document at somewhere else (`base`, `meta` — which can carry a
 * refresh redirect, and `link`, which pulls a remote stylesheet). `form` goes
 * because a submit is an outbound request carrying file content.
 */
const FORBIDDEN_TAGS = new Set([
  "script",
  "iframe",
  "object",
  "embed",
  "applet",
  "frame",
  "frameset",
  "portal",
  "template",
  "base",
  "meta",
  "link",
  "form",
  "noscript",
  "animate",
  "set",
  "feimage",
  // Media elements would stream a remote source on open; the preview shows a
  // document, and a markup file is not a way to autoplay from the network.
  "audio",
  "video",
  "source",
  "track",
]);

/** Attributes that resolve to a URL and therefore need a scheme check. */
const URL_ATTRIBUTES = new Set([
  "href",
  "src",
  "srcset",
  "xlink:href",
  "action",
  "formaction",
  "srcdoc",
  "data",
  "poster",
  "background",
  "ping",
  "longdesc",
  "cite",
]);

/** Schemes a hyperlink may keep. Everything else, `javascript:` included, goes. */
const SAFE_LINK_SCHEME = /^(?:https?:|mailto:|#)/i;
/** The only scheme a subresource may keep: inline data the file carries itself. */
const SAFE_EMBEDDED_SCHEME = /^data:(?!text\/html|image\/svg\+xml)/i;
/** Same-document SVG fragment references (e.g. `#clip0`, `#grad1`). */
const SAFE_FRAGMENT_REF = /^#[A-Za-z0-9_.:-]+$/;
const BLOB_SCHEME = /^blob:/i;
/**
 * Image sources an `<img>` / SVG `<image>` may keep: any inline `data:image/*`,
 * SVG included. An SVG loaded as an image runs no script and fetches nothing,
 * which is why the SVG preview itself renders through `<img>`; docx-preview
 * emits Word's vector images exactly this way. Every other subresource slot
 * still refuses `image/svg+xml` through `SAFE_EMBEDDED_SCHEME`.
 */
const SAFE_IMAGE_SOURCE = /^data:image\//i;
/** External link schemes collected for the host's link list. */
const EXTERNAL_LINK_SCHEME = /^(?:https?:|mailto:)/i;
/** Upper bounds on the link list, so a generated document cannot flood it. */
const MAX_COLLECTED_LINKS = 200;
const MAX_LINK_TEXT_LENGTH = 120;

/** Elements whose URL attribute loads a subresource rather than linking out. */
const SUBRESOURCE_TAGS = new Set(["img", "image", "use", "input", "td", "th", "body", "table"]);

/** Restrictive CSP embedded inside every sandboxed preview `srcdoc`. */
export const SANDBOXED_PREVIEW_CSP =
  "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; frame-src 'none';";

export interface SanitizeTreeOptions {
  /**
   * Temporarily keep `blob:` subresource URLs (attributes and CSS `url()`)
   * while the caller is about to inline them into `data:` URLs before
   * serialising to `srcdoc`.
   */
  allowBlobSubresources?: boolean;
  /** Strip `<style>` elements outright instead of sanitising their contents. */
  stripStyleElements?: boolean;
}

/** An external hyperlink found in a previewed document. */
export interface PreviewLink {
  href: string;
  /** The link's visible text (trimmed, bounded); empty when it has none. */
  text: string;
}

export interface SanitizeTreeResult {
  /**
   * External links (`http(s):`, `mailto:`), de-duplicated by `href`, in
   * document order.
   *
   * Their `href`s are removed from the tree. A `sandbox=""` frame cannot open
   * a popup (no `allow-popups`) and must not navigate itself to a remote page,
   * so a live link inside it either does nothing or replaces the preview with
   * the remote site. The host lists these instead and opens one through the
   * system browser (`openExternalLink`), which keeps the frame free of every
   * sandbox allowance.
   */
  links: PreviewLink[];
}

function stripDangerousAttributes(
  element: Element,
  options: SanitizeTreeOptions = {},
): void {
  const attributes = element.attributes;
  // Indexed, reverse, and skipping elements that carry no attributes at all:
  // this loop runs once per element in the document, and materialising an
  // array per element measured about twice as slow on a multi-megabyte file.
  // Reverse because removing an attribute reindexes the live collection.
  for (let index = attributes.length - 1; index >= 0; index -= 1) {
    const attribute = attributes[index];
    if (!attribute) continue;
    const name = attribute.name.toLowerCase();

    // Every inline event handler, whatever the element.
    if (name.startsWith("on")) {
      element.removeAttribute(attribute.name);
      continue;
    }
    // `srcdoc` nests a whole document; there is no safe value for it here.
    if (name === "srcdoc") {
      element.removeAttribute(attribute.name);
      continue;
    }
    if (!URL_ATTRIBUTES.has(name)) continue;

    const value = attribute.value.trim();
    const tag = element.tagName.toLowerCase();
    const isSubresource =
      SUBRESOURCE_TAGS.has(tag) ||
      name === "srcset" ||
      name === "poster" ||
      name === "background" ||
      name === "ping";

    // A subresource may only be inline `data:` (or a transient `blob:` about
    // to be inlined), except `<use href="#id">` which references an internal
    // same-document SVG symbol or clip path. Anything remote is dropped: it
    // would tell a third party the moment the user opened the file, and
    // `data:text/html` / `data:image/svg+xml` are excluded because they carry
    // documents.
    const isImageSource =
      (tag === "img" && name === "src") ||
      (tag === "image" && (name === "href" || name === "xlink:href"));
    const isEmbedded =
      SAFE_EMBEDDED_SCHEME.test(value) ||
      (isImageSource && SAFE_IMAGE_SOURCE.test(value)) ||
      (Boolean(options.allowBlobSubresources) && BLOB_SCHEME.test(value)) ||
      (tag === "use" &&
        (name === "href" || name === "xlink:href") &&
        SAFE_FRAGMENT_REF.test(value));
    const allowed = isSubresource
      ? isEmbedded
      : SAFE_LINK_SCHEME.test(value) || isEmbedded;

    if (!allowed) element.removeAttribute(attribute.name);
  }
}

/**
 * Decode safe CSS backslash escapes and strip comments before matching
 * subresource constructs (`@import`, `url()`, `image-set()`, `src()`).
 *
 * Control characters are dropped, while syntax-delimiting characters (`"`, `'`,
 * `\`, `<`, `>`, `/`) stay escaped so decoding cannot break out of CSS strings
 * or introduce an HTML closing tag sequence.
 *
 * Whitespace escapes (`\9` tab, `\a` line feed, `\d` carriage return, `\20`
 * space) are kept as escapes: they are the only way to put those characters in
 * a CSS string, and docx-preview ends every numbered-list marker with
 * `content: "…\9"` — dropping it glued "1." to the item text. Kept escaped
 * rather than decoded because a raw newline would end the string early.
 */
function stripCssCommentsAndEscapes(css: string): string {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\\([0-9a-fA-F]{1,6})\s?/g, (match, hex: string) => {
      const code = Number.parseInt(hex, 16);
      if (code === 0x09 || code === 0x0a || code === 0x0d || code === 0x20) {
        return match;
      }
      if (!Number.isFinite(code) || code < 0x20 || code === 0x7f || code > 0x10ffff) {
        return "";
      }
      if (
        code === 0x22 || // "
        code === 0x27 || // '
        code === 0x2f || // /
        code === 0x3c || // <
        code === 0x3e || // >
        code === 0x5c // \
      ) {
        return match;
      }
      return String.fromCodePoint(code);
    })
    .replace(/\\([^\r\n\f0-9a-fA-F])/g, (match, ch: string) => {
      if (ch === '"' || ch === "'" || ch === "\\" || ch === "<" || ch === ">" || ch === "/") {
        return match;
      }
      return ch;
    });
}

/**
 * Replace `image-set(...)` and `-webkit-image-set(...)` calls using a balanced
 * parenthesis scanner so nested `url(...)` arguments do not truncate early and
 * leave trailing declarations corrupted.
 */
function stripImageSetCalls(css: string): string {
  const opener = /(?:-webkit-)?image-set\s*\(/gi;
  let result = "";
  let cursor = 0;

  while (cursor < css.length) {
    opener.lastIndex = cursor;
    const match = opener.exec(css);
    if (!match) {
      result += css.slice(cursor);
      break;
    }

    result += css.slice(cursor, match.index);
    let idx = match.index + match[0].length;
    let depth = 1;
    let quote: string | null = null;

    while (idx < css.length && depth > 0) {
      const ch = css[idx];
      if (quote) {
        if (ch === "\\") {
          idx += 2;
          continue;
        }
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === "(") {
        depth += 1;
      } else if (ch === ")") {
        depth -= 1;
      }
      idx += 1;
    }

    if (depth > 0) {
      // Unbalanced input: discard up to the next statement/block boundary.
      let boundary = match.index + match[0].length;
      while (boundary < css.length && css[boundary] !== ";" && css[boundary] !== "}") {
        boundary += 1;
      }
      result += "none";
      cursor = boundary;
    } else {
      result += "none";
      cursor = idx;
    }
  }

  return result;
}

const CSS_IMPORT_PATTERN =
  /@import(?:\s+(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^;{}])*|[^;{}]*);?/gi;

const CSS_URL_PATTERN =
  /\b(?:url|src)\(\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|([^)'"]*))\s*\)/gi;

/**
 * Neutralises remote references inside a `<style>` block or a `style=`
 * attribute. CSS `url()`, `image-set()`, and `src()` are subresource loads,
 * and `@import` pulls in a whole remote stylesheet. Same-document SVG fragment
 * references (`url(#id)`) and safe inline `data:` URIs are preserved, and so
 * are `blob:` URLs when `allowBlobSubresources` is set (the caller inlines
 * them before the markup leaves the off-DOM tree).
 */
export function sanitizeCss(
  css: string,
  options: Pick<SanitizeTreeOptions, "allowBlobSubresources"> = {},
): string {
  const normalized = stripCssCommentsAndEscapes(css);
  const withoutImports = normalized.replace(CSS_IMPORT_PATTERN, "");
  const withoutImageSets = stripImageSetCalls(withoutImports);
  const withoutRemoteUrls = withoutImageSets.replace(
    CSS_URL_PATTERN,
    (match, dq?: string, sq?: string, unquoted?: string) => {
      const rawUrl = (dq ?? sq ?? unquoted ?? "").trim();
      return SAFE_EMBEDDED_SCHEME.test(rawUrl) ||
        SAFE_FRAGMENT_REF.test(rawUrl) ||
        (Boolean(options.allowBlobSubresources) && BLOB_SCHEME.test(rawUrl))
        ? match
        : "none";
    },
  );
  // Prevent any decoded sequence from closing a surrounding `<style>` tag when
  // serialised into HTML `srcdoc`.
  return withoutRemoteUrls.replace(/<\s*\//g, "\\3c /");
}

/**
 * Take an anchor's external link out of the tree and into `links`.
 *
 * In-document `#fragment` links stay: following one only scrolls the frame.
 */
function extractLink(
  element: Element,
  links: PreviewLink[],
  seen: Set<string>,
): void {
  for (const name of ["href", "xlink:href"]) {
    const href = element.getAttribute(name)?.trim();
    if (!href || href.startsWith("#")) continue;
    element.removeAttribute(name);
    if (
      EXTERNAL_LINK_SCHEME.test(href) &&
      !seen.has(href) &&
      links.length < MAX_COLLECTED_LINKS
    ) {
      seen.add(href);
      const text = (element.textContent ?? "").replace(/\s+/g, " ").trim();
      links.push({ href, text: text.slice(0, MAX_LINK_TEXT_LENGTH) });
    }
  }
  element.removeAttribute("target");
}

/**
 * Sanitise an off-DOM tree in place. Shared by HTML, SVG, DOCX, and PPTX
 * renderers before markup is serialised into a sandboxed frame.
 *
 * Returns the external links it took out of the tree (see
 * `SanitizeTreeResult.links`).
 */
export function sanitizeDomTree(
  root: ParentNode,
  options: SanitizeTreeOptions = {},
): SanitizeTreeResult {
  const links: PreviewLink[] = [];
  const seenLinks = new Set<string>();
  for (const element of Array.from(root.querySelectorAll("*"))) {
    const tag = element.tagName.toLowerCase();
    if (FORBIDDEN_TAGS.has(tag)) {
      element.remove();
      continue;
    }
    if (tag === "style") {
      if (options.stripStyleElements) {
        element.remove();
      } else {
        element.textContent = sanitizeCss(element.textContent ?? "", options);
      }
      continue;
    }
    stripDangerousAttributes(element, options);
    const inlineStyle = element.getAttribute("style");
    if (inlineStyle) element.setAttribute("style", sanitizeCss(inlineStyle, options));
    if (tag === "a" || tag === "area") extractLink(element, links, seenLinks);
  }
  return { links };
}

/**
 * Wrap already-sanitised markup into a complete HTML document with a strict
 * `<meta http-equiv="Content-Security-Policy">` for `<iframe sandbox="" srcDoc>`.
 */
export function wrapSandboxedPreviewHtml({
  baseCss = "",
  stylesHtml = "",
  bodyHtml,
}: {
  baseCss?: string;
  stylesHtml?: string;
  bodyHtml: string;
}): string {
  return (
    `<!DOCTYPE html><html><head><meta charset="utf-8">` +
    `<meta http-equiv="Content-Security-Policy" content="${SANDBOXED_PREVIEW_CSP}">` +
    (baseCss ? `<style>${baseCss}</style>` : "") +
    `${stylesHtml}</head><body>${bodyHtml}</body></html>`
  );
}

/**
 * Strip everything executable or outbound from an HTML document and return the
 * result as a document string for a sandboxed frame's `srcdoc`.
 *
 * Returns the document's own markup, so a fragment stays a fragment and a full
 * page keeps its `<head>` styling.
 */
export function sanitizeHtmlDocument(html: string): string {
  return sanitizeHtmlDocumentWithLinks(html).html;
}

/** `sanitizeHtmlDocument`, also returning the external links it removed. */
export function sanitizeHtmlDocumentWithLinks(html: string): {
  html: string;
  links: PreviewLink[];
} {
  if (typeof DOMParser === "undefined") return { html: "", links: [] };
  const parsed = new DOMParser().parseFromString(html, "text/html");
  const { links } = sanitizeDomTree(parsed);
  return { html: parsed.documentElement?.outerHTML ?? "", links };
}

/**
 * Inject the strict preview CSP `<meta>` into an already-sanitised HTML
 * document string before passing it to `<iframe sandbox="" srcDoc>`.
 *
 * Uses `DOMParser` rather than string matching so `<head>` appearing inside an
 * attribute value cannot misplace the policy tag.
 */
export function withSandboxedPreviewCsp(sanitizedHtml: string): string {
  if (typeof DOMParser === "undefined") {
    return wrapSandboxedPreviewHtml({ bodyHtml: sanitizedHtml });
  }
  const parsed = new DOMParser().parseFromString(sanitizedHtml, "text/html");
  const meta = parsed.createElement("meta");
  meta.setAttribute("http-equiv", "Content-Security-Policy");
  meta.setAttribute("content", SANDBOXED_PREVIEW_CSP);
  parsed.head.prepend(meta);
  return `<!DOCTYPE html>${parsed.documentElement.outerHTML}`;
}

/**
 * Strip everything executable or outbound from an SVG document.
 *
 * Returns `null` when the bytes are not an SVG at all (or the parser rejected
 * them), which the renderer turns into an honest "couldn't preview" state
 * rather than handing unknown markup to the DOM.
 */
export function sanitizeSvgDocument(svg: string): string | null {
  if (typeof DOMParser === "undefined") return null;
  const parsed = new DOMParser().parseFromString(svg, "image/svg+xml");
  // `image/svg+xml` reports a malformed document as a `<parsererror>` root
  // rather than throwing.
  if (parsed.getElementsByTagName("parsererror").length > 0) return null;
  const root = parsed.documentElement;
  if (!root || root.tagName.toLowerCase() !== "svg") return null;
  sanitizeDomTree(parsed);
  stripDangerousAttributes(root);
  return new XMLSerializer().serializeToString(root);
}
