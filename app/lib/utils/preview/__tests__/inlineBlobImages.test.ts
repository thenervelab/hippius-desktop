import { describe, expect, it, vi } from "vitest";

import {
  imageBlobToDataUri,
  inlineBlobImages,
  sniffImageMime,
  type BlobDataUriCache,
} from "@/app/lib/utils/preview/inlineBlobImages";
import { sanitizeDomTree } from "@/app/lib/utils/preview/sanitizeMarkup";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const SVG = new TextEncoder().encode(`<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>`);

function root(html: string): HTMLDivElement {
  const doc = document.implementation.createHTMLDocument("");
  const element = doc.createElement("div");
  element.innerHTML = html;
  return element;
}

describe("sniffImageMime", () => {
  it.each([
    ["png", PNG, "image/png"],
    ["jpeg", JPEG, "image/jpeg"],
    ["gif", new TextEncoder().encode("GIF89a...."), "image/gif"],
    ["webp", new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "), "image/webp"],
    ["tiff", new Uint8Array([0x49, 0x49, 0x2a, 0x00, 8]), "image/tiff"],
    ["svg", SVG, "image/svg+xml"],
  ])("identifies %s from its bytes", (_name, bytes, mime) => {
    expect(sniffImageMime(bytes)).toBe(mime);
  });

  it("does not call arbitrary bytes or HTML containing <svg> an image", () => {
    expect(sniffImageMime(new TextEncoder().encode("<html><body>hi</body></html>"))).toBeNull();
    expect(
      sniffImageMime(new TextEncoder().encode("<html><body><svg></svg></body></html>")),
    ).toBeNull();
    expect(sniffImageMime(new TextEncoder().encode("<!DOCTYPE html><svg/>"))).toBeNull();
    expect(sniffImageMime(new Uint8Array([1, 2, 3, 4]))).toBeNull();
    // SVG preceded by BOM, XML comments, XML declaration, and SVG DOCTYPE still sniffs.
    const withPreamble = new TextEncoder().encode(
      `\uFEFF<!-- lead --><?xml version="1.0"?><!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x"><svg/>`,
    );
    expect(sniffImageMime(withPreamble)).toBe("image/svg+xml");
  });
});

describe("imageBlobToDataUri", () => {
  it("sniffs the blob pptx-viewer types application/octet-stream for an unknown extension", async () => {
    const uri = await imageBlobToDataUri(new Blob([PNG], { type: "application/octet-stream" }));
    expect(uri?.startsWith("data:image/png;base64,")).toBe(true);
    const untyped = await imageBlobToDataUri(new Blob([JPEG]));
    expect(untyped?.startsWith("data:image/jpeg;base64,")).toBe(true);
  });

  it("inlines an SVG picture, which only ever renders as an image", async () => {
    const uri = await imageBlobToDataUri(new Blob([SVG], { type: "image/svg+xml;charset=utf-8" }));
    expect(uri?.startsWith("data:image/svg+xml;base64,")).toBe(true);
  });

  it("refuses types no frame should load", async () => {
    expect(await imageBlobToDataUri(new Blob(["<p>x</p>"], { type: "text/html" }))).toBeNull();
    expect(await imageBlobToDataUri(new Blob([PNG], { type: "image/emf" }))).toBeNull();
    expect(await imageBlobToDataUri(new Blob(["plain text"]))).toBeNull();
  });
});

describe("inlineBlobImages", () => {
  it("inlines image sources and inline-style url()s that survived sanitising", async () => {
    const tree = root(
      `<svg><image href="blob:http://localhost/a"/></svg>` +
        `<div id="bg" style="background-image: url('blob:http://localhost/b'); color: red"></div>`,
    );
    // The real order: sanitise with blob: kept, then inline.
    sanitizeDomTree(tree, { allowBlobSubresources: true });
    expect(tree.querySelector("#bg")?.getAttribute("style")).toContain("blob:");

    const load = vi.fn(async () => new Blob([PNG], { type: "image/png" }));
    const complete = await inlineBlobImages(tree, new Map(), load);

    expect(complete).toBe(true);
    expect(tree.querySelector("image")?.getAttribute("href")).toMatch(/^data:image\/png;base64,/);
    const style = tree.querySelector("#bg")?.getAttribute("style") ?? "";
    expect(style).toMatch(/url\("data:image\/png;base64,[^"]+"\)/);
    expect(style).toContain("color: red");
    expect(style).not.toContain("blob:");
  });

  it("reports an incomplete render and caches no failure, so the next render retries", async () => {
    const cache: BlobDataUriCache = new Map();
    const failing = vi.fn(async () => {
      throw new Error("read failed");
    });
    const first = root(`<img src="blob:http://localhost/a"><div style="background:url(blob:http://localhost/a)"></div>`);
    expect(await inlineBlobImages(first, cache, failing)).toBe(false);
    expect(first.querySelector("img")?.hasAttribute("src")).toBe(false);
    expect(first.querySelector("div")?.getAttribute("style")).toBe("background:none");
    expect(cache.size).toBe(0);

    const working = vi.fn(async () => new Blob([PNG], { type: "image/png" }));
    const second = root(`<img src="blob:http://localhost/a">`);
    expect(await inlineBlobImages(second, cache, working)).toBe(true);
    expect(second.querySelector("img")?.getAttribute("src")).toMatch(/^data:image\/png/);

    // A success is kept: the same image on another slide is not read again.
    const third = root(`<img src="blob:http://localhost/a">`);
    await inlineBlobImages(third, cache, working);
    expect(working).toHaveBeenCalledTimes(1);
  });

  it("drops a picture no WebView can draw without treating the render as incomplete", async () => {
    // pptx-viewer types EMF media image/emf; re-reading it cannot help, so the
    // slide is still cacheable and the refusal is remembered.
    const cache: BlobDataUriCache = new Map();
    const emf = vi.fn(async () => new Blob([new Uint8Array([1, 0, 0, 0])], { type: "image/emf" }));
    const tree = root(`<img src="blob:http://localhost/emf">`);
    expect(await inlineBlobImages(tree, cache, emf)).toBe(true);
    expect(tree.querySelector("img")?.hasAttribute("src")).toBe(false);
    await inlineBlobImages(root(`<img src="blob:http://localhost/emf">`), cache, emf);
    expect(emf).toHaveBeenCalledTimes(1);
  });

  it("never inlines image/svg+xml into CSS style url() while keeping it on <img>", async () => {
    const cache: BlobDataUriCache = new Map();
    const loadSvg = vi.fn(async () => new Blob([SVG], { type: "image/svg+xml" }));
    const tree = root(
      `<img src="blob:http://localhost/vec">` +
        `<div id="bg" style="background:url('blob:http://localhost/vec'); color: green"></div>`,
    );
    expect(await inlineBlobImages(tree, cache, loadSvg)).toBe(true);
    expect(tree.querySelector("img")?.getAttribute("src")).toMatch(/^data:image\/svg\+xml;base64,/);
    expect(tree.querySelector("#bg")?.getAttribute("style")).toBe("background:none; color: green");
  });

  it("enforces per-image and cumulative total byte caps across a cache", async () => {
    const cache: BlobDataUriCache = new Map();
    const makePng = (size: number) => {
      const bytes = new Uint8Array(size);
      bytes.set(PNG);
      return new Blob([bytes], { type: "image/png" });
    };
    const load = vi.fn(async (url: string) => {
      if (url.endsWith("/huge")) return makePng(64);
      return makePng(24);
    });

    // Per-image cap (32 B) rejects `/huge` (64 B) while allowing `/a` (24 B).
    const first = root(
      `<img id="huge" src="blob:http://localhost/huge"><img id="a" src="blob:http://localhost/a">`,
    );
    expect(
      await inlineBlobImages(first, cache, load, { maxImageBytes: 32, maxTotalBytes: 40 }),
    ).toBe(true);
    expect(first.querySelector("#huge")?.hasAttribute("src")).toBe(false);
    expect(first.querySelector("#a")?.getAttribute("src")).toMatch(/^data:image\/png;base64,/);

    // Total cap (40 B) already has 24 B used, so a second distinct 24 B image `/b` is dropped.
    const second = root(`<img id="b" src="blob:http://localhost/b">`);
    expect(
      await inlineBlobImages(second, cache, load, { maxImageBytes: 32, maxTotalBytes: 40 }),
    ).toBe(true);
    expect(second.querySelector("#b")?.hasAttribute("src")).toBe(false);
  });

  it("treats non-OK HTTP responses from the fallback fetch loader as failed reads", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 404,
      blob: async () => new Blob([PNG], { type: "image/png" }),
    }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const cache: BlobDataUriCache = new Map();
      const tree = root(`<img src="blob:http://localhost/missing">`);
      expect(await inlineBlobImages(tree, cache)).toBe(false);
      expect(tree.querySelector("img")?.hasAttribute("src")).toBe(false);
      expect(cache.size).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
