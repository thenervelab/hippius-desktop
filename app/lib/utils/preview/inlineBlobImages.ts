/**
 * Turns the `blob:` image URLs a renderer (pptx-viewer) leaves in an off-DOM
 * tree into inline `data:` URIs, so the markup can render inside an opaque
 * `sandbox=""` frame: a `blob:` URL belongs to the app's origin, and the frame
 * neither shares that origin nor may load anything but `data:` (its CSP).
 */

/**
 * Image types a preview may inline. Raster formats every WebView decodes,
 * TIFF (WebKit decodes it, the others show nothing), and SVG: an SVG used as an
 * image runs no script and loads nothing. EMF/WMF are absent because no
 * WebView can draw them.
 */
const INLINE_IMAGE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/bmp",
  "image/avif",
  "image/tiff",
  "image/x-icon",
  "image/vnd.microsoft.icon",
  "image/svg+xml",
]);

/** Blob types that say nothing about the content, so the bytes decide. */
const UNTYPED_MIMES = new Set(["", "application/octet-stream"]);

function startsWith(bytes: Uint8Array, signature: number[], offset = 0): boolean {
  if (bytes.length < offset + signature.length) return false;
  return signature.every((byte, index) => bytes[offset + index] === byte);
}

function ascii(bytes: Uint8Array, start: number, end: number): string {
  return String.fromCharCode(...bytes.subarray(start, Math.min(end, bytes.length)));
}

/**
 * Identify an image from its first bytes.
 *
 * pptx-viewer types each blob from the media part's file extension and falls
 * back to `application/octet-stream` for any extension it does not know
 * (`image1.jfif`, `image2` with none), so a deck whose media is named that way
 * would otherwise lose every picture.
 */
export function sniffImageMime(bytes: Uint8Array): string | null {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (ascii(bytes, 0, 6) === "GIF87a" || ascii(bytes, 0, 6) === "GIF89a") return "image/gif";
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") return "image/webp";
  if (ascii(bytes, 0, 2) === "BM") return "image/bmp";
  if (startsWith(bytes, [0x49, 0x49, 0x2a, 0x00]) || startsWith(bytes, [0x4d, 0x4d, 0x00, 0x2a])) {
    return "image/tiff";
  }
  if (ascii(bytes, 4, 8) === "ftyp" && /^avi[fs]$/.test(ascii(bytes, 8, 12))) return "image/avif";
  if (startsWith(bytes, [0x00, 0x00, 0x01, 0x00])) return "image/x-icon";
  const head = new TextDecoder("utf-8", { fatal: false })
    .decode(bytes.subarray(0, 1024))
    .replace(/^﻿/, "")
    .trimStart();
  if (head.startsWith("<") && /<svg[\s>]/i.test(head)) return "image/svg+xml";
  return null;
}

function readAsDataUri(blob: Blob): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(blob);
  });
}

/** The first KiB of a blob (FileReader, which every WebView and jsdom have). */
function readHead(blob: Blob): Promise<Uint8Array | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve(reader.result instanceof ArrayBuffer ? new Uint8Array(reader.result) : null);
    reader.onerror = () => resolve(null);
    reader.readAsArrayBuffer(blob.slice(0, 1024));
  });
}

/**
 * Encode an image blob as a `data:` URI whose type this module chose, or
 * `null` when it is not an image a preview may inline.
 *
 * The declared type is trusted only when it is on the allowlist; an untyped
 * blob is sniffed. The URI is built from a re-typed copy, so a blob's own
 * `type` (parameters included) never reaches the markup.
 */
export async function imageBlobToDataUri(blob: Blob): Promise<string | null> {
  const declared = (blob.type.split(";")[0] ?? "").trim().toLowerCase();
  let mime: string | null = INLINE_IMAGE_MIMES.has(declared) ? declared : null;
  if (!mime && UNTYPED_MIMES.has(declared)) {
    const head = await readHead(blob);
    mime = head ? sniffImageMime(head) : null;
  }
  if (!mime || !INLINE_IMAGE_MIMES.has(mime)) return null;
  const result = await readAsDataUri(new Blob([blob], { type: mime }));
  return result?.startsWith(`data:${mime};`) ? result : null;
}

/** Resolves a `blob:` URL to its content. Injectable for tests. */
export type BlobLoader = (url: string) => Promise<Blob>;

const fetchBlob: BlobLoader = async (url) => (await fetch(url)).blob();

/**
 * The outcome for one `blob:` URL: its `data:` URI, or `null` with whether
 * that was a failed read (worth retrying) or a type that is never inlined.
 */
interface InlineOutcome {
  dataUri: string | null;
  failed: boolean;
}

/**
 * Shared per document, so an image used on many slides is read and encoded
 * once. A failed read is not kept: the next render retries it instead of
 * leaving that image blank until the file is reopened. A refused type (EMF,
 * say) is kept, since reading it again cannot change the answer.
 */
export type BlobDataUriCache = Map<string, Promise<InlineOutcome>>;

function dataUriFor(url: string, cache: BlobDataUriCache, load: BlobLoader): Promise<InlineOutcome> {
  const cached = cache.get(url);
  if (cached) return cached;
  const pending: Promise<InlineOutcome> = load(url)
    .then(imageBlobToDataUri)
    .then(
      (dataUri): InlineOutcome => ({ dataUri, failed: false }),
      (): InlineOutcome => ({ dataUri: null, failed: true }),
    )
    .then((outcome) => {
      if (outcome.failed && cache.get(url) === pending) cache.delete(url);
      return outcome;
    });
  cache.set(url, pending);
  return pending;
}

const BLOB_ATTRIBUTES = ["src", "href", "xlink:href"] as const;
const CSS_BLOB_URL = /url\(\s*(["']?)(blob:[^"')\s]+)\1\s*\)/gi;

/**
 * Replace every `blob:` URL under `root` — on `<img>`/`<image>` sources and
 * inside inline `style` `url()`s — with a `data:` URI, or remove it when it
 * cannot be inlined.
 *
 * Returns `false` when an image could not be read, so the caller can avoid
 * caching a render that came out with a gap a retry would fill.
 *
 * Note: each slide's markup carries its own copy of an inlined image (the
 * frames share no origin, so nothing else can be shared); the cache keeps that
 * to one encode per image, not one string.
 */
export async function inlineBlobImages(
  root: Element,
  cache: BlobDataUriCache,
  load: BlobLoader = fetchBlob,
): Promise<boolean> {
  let complete = true;
  const work: Promise<void>[] = [];

  for (const element of Array.from(root.querySelectorAll("img, image"))) {
    for (const attr of BLOB_ATTRIBUTES) {
      const value = element.getAttribute(attr)?.trim();
      if (!value || !/^blob:/i.test(value)) continue;
      work.push(
        dataUriFor(value, cache, load).then(({ dataUri, failed }) => {
          if (failed) complete = false;
          if (dataUri) {
            element.setAttribute(attr, dataUri);
          } else {
            element.removeAttribute(attr);
          }
        }),
      );
    }
  }

  for (const element of Array.from(root.querySelectorAll("[style]"))) {
    const style = element.getAttribute("style") ?? "";
    if (!/blob:/i.test(style)) continue;
    const urls = Array.from(style.matchAll(CSS_BLOB_URL), (match) => match[2]);
    work.push(
      Promise.all(urls.map((url) => dataUriFor(url, cache, load))).then((outcomes) => {
        const byUrl = new Map(urls.map((url, index) => [url, outcomes[index]]));
        const next = style.replace(CSS_BLOB_URL, (_match, _quote, url: string) => {
          const outcome = byUrl.get(url);
          if (outcome?.failed) complete = false;
          return outcome?.dataUri ? `url("${outcome.dataUri}")` : "none";
        });
        element.setAttribute("style", next);
      }),
    );
  }

  await Promise.all(work);
  return complete;
}
