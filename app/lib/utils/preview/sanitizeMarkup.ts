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
  // SVG SMIL animation elements can mutate `href` / attributes or schedule
  // state changes without JavaScript.
  "animate",
  "animatecolor",
  "animatemotion",
  "animatetransform",
  "set",
  "mpath",
  "discard",
  "feimage",
  // Media elements would stream a remote source on open; the preview shows a
  // document, and a markup file is not a way to autoplay from the network.
  "audio",
  "video",
  "source",
  "track",
]);

const XLINK_NAMESPACE = "http://www.w3.org/1999/xlink";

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

/**
 * Raster image MIME types permitted in inline `data:` subresources (both HTML
 * attributes and CSS `url()`). Strict allowlist — document MIME types such as
 * `text/html` and `application/xhtml+xml` are never permitted.
 */
const SAFE_DATA_IMAGE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/bmp",
  "image/avif",
  "image/tiff",
  "image/x-icon",
  "image/vnd.microsoft.icon",
]);

/**
 * Font MIME types permitted in inline `data:` URLs inside an `@font-face`
 * block (whose only URL-valued descriptor is `src`), so the embedded fonts
 * `docx-preview` declares keep rendering. `application/octet-stream` is here
 * because docx-preview types every embedded font that way, and the obfuscated
 * font type is the content type Word stores embedded fonts under (some
 * documents carry it through to the data URL). Never allowed in
 * any other CSS `url()` or on element attributes (`<img>`, `<a>`, etc.).
 */
const SAFE_DATA_FONT_MIMES = new Set([
  "font/ttf",
  "font/otf",
  "font/woff",
  "font/woff2",
  "font/sfnt",
  "application/font-woff",
  "application/font-woff2",
  "application/font-sfnt",
  "application/x-font-ttf",
  "application/x-font-opentype",
  "application/vnd.ms-fontobject",
  "application/octet-stream",
  "application/vnd.openxmlformats-officedocument.obfuscatedfont",
]);

/** Schemes a hyperlink may keep before external link extraction runs. */
const SAFE_LINK_SCHEME = /^(?:https?:|mailto:|#)/i;
/** Same-document SVG fragment references (e.g. `#clip0`, `#grad1`). */
const SAFE_FRAGMENT_REF = /^#[A-Za-z0-9_.:-]+$/;
const BLOB_SCHEME = /^blob:/i;
/** Upper bounds on the link list, so a generated document cannot flood it. */
const MAX_COLLECTED_LINKS = 200;
const MAX_LINK_TEXT_LENGTH = 120;

/** Elements whose URL attribute loads a subresource rather than linking out. */
const SUBRESOURCE_TAGS = new Set(["img", "image", "use", "input", "td", "th", "body", "table"]);

/**
 * Strip ASCII tabs/newlines (which browsers ignore inside URL schemes per
 * WHATWG URL parsing) and trim outer whitespace before checking any scheme.
 */
function normalizeUrlForSchemeCheck(value: string): string {
  return value.replace(/[\t\n\r]/g, "").trim();
}

function parseDataUriMime(normalizedUrl: string): string | null {
  if (!/^data:/i.test(normalizedUrl)) return null;
  const comma = normalizedUrl.indexOf(",");
  if (comma === -1) return null;
  const header = normalizedUrl.slice(5, comma);
  const mime = (header.split(";")[0] ?? "").trim().toLowerCase();
  return mime || null;
}

/**
 * Allowlist check for inline `data:` URIs.
 *
 * `image/svg+xml` is permitted ONLY when `allowSvgImage` is set (strictly
 * `<img src>` and SVG `<image href|xlink:href>`): an SVG loaded as an image
 * runs no script and fetches nothing, and docx-preview emits Word's vector
 * images this way. Every other slot refuses `image/svg+xml`.
 */
function isAllowedDataUri(
  normalizedUrl: string,
  {
    allowSvgImage = false,
    allowFonts = false,
  }: { allowSvgImage?: boolean; allowFonts?: boolean } = {},
): boolean {
  const mime = parseDataUriMime(normalizedUrl);
  if (!mime) return false;
  if (SAFE_DATA_IMAGE_MIMES.has(mime)) return true;
  if (allowSvgImage && mime === "image/svg+xml") return true;
  if (allowFonts && SAFE_DATA_FONT_MIMES.has(mime)) return true;
  return false;
}

/**
 * Match `href`, `xlink:href`, and any custom-prefixed XLink `*:href` attribute
 * (such as `xl:href` bound to `http://www.w3.org/1999/xlink`).
 */
function isHrefAttribute(attribute: Attr): boolean {
  const name = attribute.name.toLowerCase();
  if (name === "href" || name === "xlink:href") return true;
  const local = attribute.localName.toLowerCase();
  return (
    local === "href" &&
    (attribute.namespaceURI === XLINK_NAMESPACE || name.endsWith(":href"))
  );
}

function elementLocalTag(element: Element): string {
  return (element.localName || element.tagName).toLowerCase();
}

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
  const tag = elementLocalTag(element);
  // Indexed, reverse, and skipping elements that carry no attributes at all:
  // this loop runs once per element in the document, and materialising an
  // array per element measured about twice as slow on a multi-megabyte file.
  // Reverse because removing an attribute reindexes the live collection.
  for (let index = attributes.length - 1; index >= 0; index -= 1) {
    const attribute = attributes[index];
    if (!attribute) continue;
    const name = attribute.name.toLowerCase();

    // Every inline event handler, whatever the element.
    if (name.startsWith("on") || attribute.localName.toLowerCase().startsWith("on")) {
      element.removeAttributeNode(attribute);
      continue;
    }
    // `srcdoc` nests a whole document; there is no safe value for it here.
    if (name === "srcdoc") {
      element.removeAttributeNode(attribute);
      continue;
    }
    const isHref = isHrefAttribute(attribute);
    if (!isHref && !URL_ATTRIBUTES.has(name)) continue;

    const normalized = normalizeUrlForSchemeCheck(attribute.value);
    const isSubresource =
      SUBRESOURCE_TAGS.has(tag) ||
      name === "srcset" ||
      name === "poster" ||
      name === "background" ||
      name === "ping";

    // A subresource may only be allowlisted inline `data:` (or a transient
    // `blob:` about to be inlined), except `<use href="#id">` which references
    // an internal same-document SVG symbol or clip path. Anything remote is
    // dropped, and `data:image/svg+xml` is permitted only on `<img>` / `<image>`.
    const isImageSource =
      (tag === "img" && name === "src") || (tag === "image" && isHref);
    const isEmbedded =
      isAllowedDataUri(normalized, { allowSvgImage: isImageSource }) ||
      (Boolean(options.allowBlobSubresources) && BLOB_SCHEME.test(normalized)) ||
      (tag === "use" && isHref && SAFE_FRAGMENT_REF.test(normalized));
    const allowed = isSubresource
      ? isEmbedded
      : SAFE_LINK_SCHEME.test(normalized) || isEmbedded;

    if (!allowed) element.removeAttributeNode(attribute);
  }
}

/**
 * Decode safe CSS backslash escapes, strip comments, and collapse CSS string
 * line continuations (`\\\r\n`, `\\\n`, `\\\r`, `\\\f`) before matching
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
    .replace(/\/\*[\s\S]*?(?:\*\/|$)/g, "")
    .replace(/\\(?:\r\n|[\r\n\f])/g, "")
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
 * Decode ALL CSS escapes inside a captured `url(...)` / `src(...)` argument
 * for the scheme and MIME check only (never written back to CSS), so an
 * escaped MIME type such as `url("data:image\2f svg+xml;base64,...")` or
 * `url("data:text\2f html,...")` is judged by what the browser will decode.
 */
function decodeCssValueForInspection(raw: string): string {
  const decoded = raw
    .replace(/\\(?:\r\n|[\r\n\f])/g, "")
    .replace(/\\([0-9a-fA-F]{1,6})\s?/g, (_match, hex: string) => {
      const code = Number.parseInt(hex, 16);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return "";
      return String.fromCodePoint(code);
    })
    .replace(/\\([^\r\n\f0-9a-fA-F])/g, "$1");
  return normalizeUrlForSchemeCheck(decoded);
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

/**
 * One `@font-face { … }` block. Font-face bodies hold only declarations, so a
 * block without nested braces is a whole rule; a body that does contain a
 * brace (inside a string) simply does not match and its URLs are judged as
 * ordinary CSS, which refuses font data.
 */
const FONT_FACE_BLOCK_PATTERN = /@font-face\s*\{[^{}]*\}/gi;

function fontFaceRanges(css: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  for (const match of css.matchAll(FONT_FACE_BLOCK_PATTERN)) {
    const start = match.index ?? 0;
    ranges.push([start, start + match[0].length]);
  }
  return ranges;
}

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
  const fontFaces = fontFaceRanges(withoutImageSets);
  const withoutRemoteUrls = withoutImageSets.replace(
    CSS_URL_PATTERN,
    (
      match: string,
      dq: string | undefined,
      sq: string | undefined,
      unquoted: string | undefined,
      offset: number,
    ) => {
      const inspected = decodeCssValueForInspection(dq ?? sq ?? unquoted ?? "");
      const inFontFace = fontFaces.some(([start, end]) => offset >= start && offset < end);
      return isAllowedDataUri(inspected, { allowFonts: inFontFace }) ||
        SAFE_FRAGMENT_REF.test(inspected) ||
        (Boolean(options.allowBlobSubresources) && BLOB_SCHEME.test(inspected))
        ? match
        : "none";
    },
  );
  // Prevent any decoded sequence from closing a surrounding `<style>` tag when
  // serialised into HTML `srcdoc`.
  return withoutRemoteUrls.replace(/<\s*\//g, "\\3c /");
}

/**
 * Length of the `@font-face` rules in already-sanitised CSS that carry inline
 * `data:` font files. A DOCX page frame repeats the document's styles, so this
 * is the part of each page's `srcDoc` that grows with the embedded fonts.
 */
export function embeddedFontFaceLength(css: string): number {
  let length = 0;
  for (const match of css.matchAll(FONT_FACE_BLOCK_PATTERN)) {
    if (/data:/i.test(match[0])) length += match[0].length;
  }
  return length;
}

/**
 * Remove every `@font-face` rule that carries inline `data:` font files; text
 * set in those families falls back to the frame's system fonts.
 */
export function stripEmbeddedFontFaces(css: string): string {
  return css.replace(FONT_FACE_BLOCK_PATTERN, (block) => (/data:/i.test(block) ? "" : block));
}

/**
 * Validate and normalise an external link URL (`http:`, `https:`, `mailto:`).
 * Rejects authority-less `http:foo` / `http:///foo` / `https:` (which WHATWG
 * `new URL` would otherwise fix up or fail) and bare `mailto:`.
 */
function parseExternalLinkHref(raw: string): string | null {
  const normalized = normalizeUrlForSchemeCheck(raw);
  if (!normalized) return null;
  if (/^https?:/i.test(normalized) && !/^https?:\/\/[^/\s]/i.test(normalized)) {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    return null;
  }
  if (parsed.protocol === "http:" || parsed.protocol === "https:") {
    return parsed.hostname ? parsed.href : null;
  }
  if (parsed.protocol === "mailto:") {
    return parsed.pathname.trim() ? parsed.href : null;
  }
  return null;
}

/**
 * Strip ASCII/C1 control characters and Unicode bidirectional formatting
 * overrides (RLO, LRO, LRE, RLE, PDF, LRI, RLI, FSI, PDI, LRM, RLM, ALM, BOM)
 * from link labels, so the label shown in the Links list reads in the same
 * order as the characters it is made of.
 */
function isBidiOrControlCodePoint(code: number): boolean {
  return (
    code <= 0x1f ||
    (code >= 0x7f && code <= 0x9f) ||
    code === 0x061c ||
    code === 0x200e ||
    code === 0x200f ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069) ||
    code === 0xfeff
  );
}

function sanitizeLinkText(raw: string): string {
  const collapsed = raw.replace(/\s+/g, " ");
  let cleaned = "";
  for (const ch of collapsed) {
    const code = ch.codePointAt(0);
    if (code !== undefined && !isBidiOrControlCodePoint(code)) {
      cleaned += ch;
    }
  }
  return cleaned.replace(/\s+/g, " ").trim().slice(0, MAX_LINK_TEXT_LENGTH);
}

/**
 * Take any non-subresource element's external link (`href`, `xlink:href`, or
 * custom-prefixed XLink `*:href`) out of the tree and into `links`.
 *
 * Runs on every non-subresource element (not only `<a>` / `<area>`) so WebKit
 * MathML links such as `<math href="https://...">` cannot navigate the frame.
 * In-document `#fragment` links stay: following one only scrolls the frame.
 */
function extractLink(
  element: Element,
  links: PreviewLink[],
  seen: Set<string>,
): void {
  const tag = elementLocalTag(element);
  const attributes = element.attributes;
  let removedHref = false;
  for (let index = attributes.length - 1; index >= 0; index -= 1) {
    const attribute = attributes[index];
    if (!attribute || !isHrefAttribute(attribute)) continue;
    const rawValue = normalizeUrlForSchemeCheck(attribute.value);
    if (!rawValue || rawValue.startsWith("#")) continue;
    element.removeAttributeNode(attribute);
    removedHref = true;
    const canonicalHref = parseExternalLinkHref(rawValue);
    if (
      canonicalHref &&
      !seen.has(canonicalHref) &&
      links.length < MAX_COLLECTED_LINKS
    ) {
      seen.add(canonicalHref);
      links.push({
        href: canonicalHref,
        text: sanitizeLinkText(element.textContent ?? ""),
      });
    }
  }
  if (removedHref || tag === "a" || tag === "area") {
    element.removeAttribute("target");
  }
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
    const tag = elementLocalTag(element);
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
    if (!SUBRESOURCE_TAGS.has(tag)) extractLink(element, links, seenLinks);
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

function prependSandboxedPreviewCsp(parsed: Document): void {
  const meta = parsed.createElement("meta");
  meta.setAttribute("http-equiv", "Content-Security-Policy");
  meta.setAttribute("content", SANDBOXED_PREVIEW_CSP);
  parsed.head.prepend(meta);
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
 * Sanitise an HTML document and prepend the strict preview CSP `<meta>` in a
 * single `DOMParser` pass, ready for `<iframe sandbox="" srcDoc>`.
 */
export function sanitizeSandboxedHtmlDocument(html: string): {
  srcDoc: string;
  links: PreviewLink[];
} {
  if (typeof DOMParser === "undefined") {
    return { srcDoc: wrapSandboxedPreviewHtml({ bodyHtml: "" }), links: [] };
  }
  const parsed = new DOMParser().parseFromString(html, "text/html");
  const { links } = sanitizeDomTree(parsed);
  prependSandboxedPreviewCsp(parsed);
  return { srcDoc: `<!DOCTYPE html>${parsed.documentElement?.outerHTML ?? ""}`, links };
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
  prependSandboxedPreviewCsp(parsed);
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
  if (!root || elementLocalTag(root) !== "svg") return null;
  sanitizeDomTree(parsed);
  stripDangerousAttributes(root);
  return new XMLSerializer().serializeToString(root);
}
