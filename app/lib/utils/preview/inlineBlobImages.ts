/**
 * Turns the `blob:` image URLs a renderer (pptx-viewer) leaves in an off-DOM
 * tree into inline `data:` URIs, so the markup can render inside an opaque
 * `sandbox=""` frame: a `blob:` URL belongs to the app's origin, and the frame
 * neither shares that origin nor may load anything but `data:` (its CSP).
 */

/** Per-image raw byte cap before base64 encoding. */
export const MAX_INLINE_IMAGE_BYTES = 16 * 1024 * 1024;
/** Cumulative raw byte cap across all unique images inlined for one document. */
export const MAX_TOTAL_INLINE_IMAGE_BYTES = 64 * 1024 * 1024;

/**
 * Image types a preview may inline on `<img>` / `<image>`. Raster formats every
 * WebView decodes, TIFF (WebKit decodes it, the others show nothing), and SVG:
 * an SVG used as an image runs no script and loads nothing. Inline CSS `url()`
 * refuses `image/svg+xml` separately. EMF/WMF are absent because no WebView can
 * draw them.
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
 * Check whether the leading bytes begin an XML/SVG document whose root element
 * is `<svg>` (after optional UTF-8 BOM, whitespace, XML declarations /
 * processing instructions, XML comments, and an SVG DOCTYPE). Prevents HTML
 * documents that merely contain an `<svg>` element from sniffing as SVG.
 */
function isSvgDocumentHead(bytes: Uint8Array): boolean {
  let head = new TextDecoder("utf-8", { fatal: false })
    .decode(bytes.subarray(0, 1024))
    .replace(/^\uFEFF/, "");
  let previous = "";
  while (head !== previous) {
    previous = head;
    head = head
      .trimStart()
      .replace(/^<\?[\s\S]*?\?>/, "")
      .replace(/^<!--[\s\S]*?-->/, "")
      .replace(/^<!DOCTYPE\s+svg\b[^>]*>/i, "");
  }
  return /^<svg(?=[\s/>])/i.test(head.trimStart());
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
  if (isSvgDocumentHead(bytes)) return "image/svg+xml";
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

async function encodeImageBlob(
  blob: Blob,
  maxBytes: number,
): Promise<{ dataUri: string; mime: string } | null> {
  if (blob.size <= 0 || blob.size > maxBytes) return null;
  const declared = (blob.type.split(";")[0] ?? "").trim().toLowerCase();
  let mime: string | null = INLINE_IMAGE_MIMES.has(declared) ? declared : null;
  if (!mime && UNTYPED_MIMES.has(declared)) {
    const head = await readHead(blob);
    mime = head ? sniffImageMime(head) : null;
  }
  if (!mime || !INLINE_IMAGE_MIMES.has(mime)) return null;
  const result = await readAsDataUri(new Blob([blob], { type: mime }));
  return result?.startsWith(`data:${mime};`) ? { dataUri: result, mime } : null;
}

/**
 * Encode an image blob as a `data:` URI whose type this module chose, or
 * `null` when it exceeds `maxBytes` or is not an image a preview may inline.
 *
 * The declared type is trusted only when it is on the allowlist; an untyped
 * blob is sniffed. The URI is built from a re-typed copy, so a blob's own
 * `type` (parameters included) never reaches the markup.
 */
export async function imageBlobToDataUri(
  blob: Blob,
  maxBytes = MAX_INLINE_IMAGE_BYTES,
): Promise<string | null> {
  const encoded = await encodeImageBlob(blob, maxBytes);
  return encoded?.dataUri ?? null;
}

/** Resolves a `blob:` URL to its content. Injectable for tests and archive-backed loaders. */
export type BlobLoader = (url: string) => Promise<Blob>;

const fetchBlob: BlobLoader = async (url) => {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to read preview image (${response.status})`);
  }
  return response.blob();
};

/**
 * The outcome for one `blob:` URL: its `data:` URI and resolved MIME, or `null`
 * with whether that was a failed read (worth retrying) or a type/cap refusal.
 */
interface InlineOutcome {
  dataUri: string | null;
  mime: string | null;
  failed: boolean;
}

/**
 * Shared per document, so an image used on many slides is read and encoded
 * once. A failed read is not kept: the next render retries it instead of
 * leaving that image blank until the file is reopened. A refused type (EMF,
 * say) or over-cap image is kept, since reading it again cannot change the
 * answer.
 */
export type BlobDataUriCache = Map<string, Promise<InlineOutcome>>;

export interface InlineBlobOptions {
  maxImageBytes?: number;
  maxTotalBytes?: number;
}

/** Tracks cumulative raw image bytes encoded per document cache. */
const cacheBudgets = new WeakMap<BlobDataUriCache, { usedBytes: number }>();

function budgetFor(cache: BlobDataUriCache): { usedBytes: number } {
  let budget = cacheBudgets.get(cache);
  if (!budget) {
    budget = { usedBytes: 0 };
    cacheBudgets.set(cache, budget);
  }
  return budget;
}

function dataUriFor(
  url: string,
  cache: BlobDataUriCache,
  load: BlobLoader,
  maxImageBytes: number,
  maxTotalBytes: number,
): Promise<InlineOutcome> {
  const cached = cache.get(url);
  if (cached) return cached;
  const budget = budgetFor(cache);
  const pending: Promise<InlineOutcome> = load(url)
    .then(
      async (blob): Promise<InlineOutcome> => {
        if (blob.size <= 0 || blob.size > maxImageBytes) {
          return { dataUri: null, mime: null, failed: false };
        }
        if (budget.usedBytes + blob.size > maxTotalBytes) {
          return { dataUri: null, mime: null, failed: false };
        }
        budget.usedBytes += blob.size;
        const encoded = await encodeImageBlob(blob, maxImageBytes);
        if (!encoded) {
          budget.usedBytes -= blob.size;
          return { dataUri: null, mime: null, failed: false };
        }
        return { dataUri: encoded.dataUri, mime: encoded.mime, failed: false };
      },
      (): InlineOutcome => ({ dataUri: null, mime: null, failed: true }),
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
 * `image/svg+xml` is permitted only on `<img>` / `<image>` elements and never
 * inlined into CSS `style` `url()` values, matching `sanitizeMarkup.ts`.
 *
 * Returns `false` when an image could not be read, so the caller can avoid
 * caching a render that came out with a gap a retry would fill.
 */
export async function inlineBlobImages(
  root: Element,
  cache: BlobDataUriCache,
  load: BlobLoader = fetchBlob,
  options: InlineBlobOptions = {},
): Promise<boolean> {
  const maxImageBytes = options.maxImageBytes ?? MAX_INLINE_IMAGE_BYTES;
  const maxTotalBytes = options.maxTotalBytes ?? MAX_TOTAL_INLINE_IMAGE_BYTES;
  let complete = true;
  const work: Promise<void>[] = [];

  for (const element of Array.from(root.querySelectorAll("img, image"))) {
    for (const attr of BLOB_ATTRIBUTES) {
      const value = element.getAttribute(attr)?.trim();
      if (!value || !/^blob:/i.test(value)) continue;
      work.push(
        dataUriFor(value, cache, load, maxImageBytes, maxTotalBytes).then(
          ({ dataUri, failed }) => {
            if (failed) complete = false;
            if (dataUri) {
              element.setAttribute(attr, dataUri);
            } else {
              element.removeAttribute(attr);
            }
          },
        ),
      );
    }
  }

  for (const element of Array.from(root.querySelectorAll("[style]"))) {
    const style = element.getAttribute("style") ?? "";
    if (!/blob:/i.test(style)) continue;
    const urls = Array.from(style.matchAll(CSS_BLOB_URL), (match) => match[2]);
    work.push(
      Promise.all(
        urls.map((url) => dataUriFor(url, cache, load, maxImageBytes, maxTotalBytes)),
      ).then((outcomes) => {
        const byUrl = new Map(urls.map((url, index) => [url, outcomes[index]]));
        const next = style.replace(CSS_BLOB_URL, (_match, _quote, url: string) => {
          const outcome = byUrl.get(url);
          if (outcome?.failed) complete = false;
          // SVG is never inlined into CSS `url()` — only `<img>` / `<image>`.
          return outcome?.dataUri && outcome.mime !== "image/svg+xml"
            ? `url("${outcome.dataUri}")`
            : "none";
        });
        element.setAttribute("style", next);
      }),
    );
  }

  await Promise.all(work);
  return complete;
}
