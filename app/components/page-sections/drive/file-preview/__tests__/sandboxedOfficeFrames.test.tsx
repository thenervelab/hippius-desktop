import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import type { PPTXArchive } from "pptx-viewer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The host-side behaviour of the sandboxed Office and HTML previews: what the
 * viewer can still do around frames it can neither script nor measure —
 * page pager, per-page scaling, keyboard focus, link popover dismissal, and
 * archive-backed image inlining without `fetch("blob:...")`.
 *
 * docx-preview and pptx-viewer are replaced by stand-ins that emit the same
 * DOM shapes the real libraries do (page `section.docx` with its paper size in
 * inline style, list-marker CSS ending in `\9`, `data:image/svg+xml` pictures,
 * SVG slides with archive `getBlobUrl` images and links), so these run without
 * fixtures. Real-library end-to-end checks live in `realOfficeIsolation.test.tsx`.
 */
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke, convertFileSrc: (p: string) => p }));

const openExternalLink = vi.hoisted(() => vi.fn<(url: string) => Promise<void>>(async () => undefined));
vi.mock("@/app/lib/utils/tauri", () => ({ openExternalLink }));

const SVG_PICTURE = "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=";
const LIST_TAB_RULE = `p.docx-num-1-0:before { content: "%1."counter(docx-num-1-0, decimal)".\\9"; }`;
const docxRenderSpy = vi.hoisted(() => vi.fn());
/** Page count and embedded font sizes (base64 characters) the docx stand-in emits. */
const docxFixture = vi.hoisted(() => ({ pages: 3, fonts: [] as number[] }));

function fontFaceRule(index: number, size: number): string {
  // docx-preview types embedded fonts as application/octet-stream.
  return `@font-face { font-family: "Embedded${index}"; src: url(data:application/octet-stream;base64,${"A".repeat(size)}); }`;
}

vi.mock("docx-preview", () => ({
  renderAsync: vi.fn(
    async (
      _bytes: Uint8Array,
      body: HTMLElement,
      styles: HTMLElement,
      options?: { h?: (elem: unknown) => Node },
    ) => {
      docxRenderSpy(options);
      const doc = body.ownerDocument;
      const create = options?.h;
      const style = create
        ? (create({ tagName: "style", children: [LIST_TAB_RULE] }) as HTMLStyleElement)
        : doc.createElement("style");
      if (!create) style.textContent = LIST_TAB_RULE;
      styles.appendChild(style);
      // One <style> per embedded font file, as docx-preview's renderFontTable does.
      docxFixture.fonts.forEach((size, index) => {
        const face = doc.createElement("style");
        face.textContent = fontFaceRule(index, size);
        styles.appendChild(face);
      });
      const wrapper = doc.createElement("div");
      wrapper.className = "docx-wrapper";
      for (let page = 1; page <= docxFixture.pages; page += 1) {
        const section = doc.createElement("section");
        section.className = "docx";
        section.style.width = "612pt";
        section.style.minHeight = "792pt";
        section.innerHTML =
          `<article><p class="docx-num-1-0">Page ${page}</p>` +
          `<a href="https://example.com/terms">Terms</a><img src="${SVG_PICTURE}"></article>`;
        wrapper.appendChild(section);
      }
      body.appendChild(wrapper);
    },
  ),
}));

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const slideRenders = vi.hoisted(() => ({ count: 0, slideCount: 2 }));
const archiveCleanupSpy = vi.hoisted(() => vi.fn());

/**
 * A class instance, like the real archive: its methods live on the prototype,
 * so a wrapper that copied only own properties would lose them.
 */
const StubArchive = vi.hoisted(
  () =>
    class {
      files = new Map<string, Uint8Array>();
      getText(): string | null {
        return null;
      }
      getBytes(path: string): Uint8Array | null {
        return this.files.get(path) ?? null;
      }
      getBlobUrl(): string | null {
        throw new Error("wrapped archive should intercept getBlobUrl");
      }
      listFiles(): string[] {
        return Array.from(this.files.keys());
      }
      hasFile(path: string): boolean {
        return this.files.has(path);
      }
      cleanup(): void {
        archiveCleanupSpy();
      }
    },
);

vi.mock("pptx-viewer", () => ({
  extractPPTX: vi.fn(async (): Promise<PPTXArchive> => {
    const archive = new StubArchive();
    archive.files.set("ppt/media/image1.png", PNG);
    return archive;
  }),
  parsePPTX: vi.fn(async (archive: PPTXArchive) => {
    if (!archive.hasFile("ppt/media/image1.png") || archive.listFiles().length !== 1) {
      throw new Error("wrapped archive lost the archive's own methods");
    }
    const imageUrl = archive.getBlobUrl("ppt/media/image1.png", "image/png");
    return {
      metadata: {},
      slideSize: { width: 960, height: 540 },
      slides: Array.from({ length: slideRenders.slideCount }, (_, index) => ({
        index,
        elements: [],
        notes: "",
        imageUrl,
      })),
      theme: { colors: {}, fonts: { major: "Calibri", minor: "Calibri" } },
      slideMasters: new Map(),
      slideLayouts: new Map(),
      fonts: new Map(),
    };
  }),
  renderSlideToElement: vi.fn(
    (
      presentation: { slides: Array<{ imageUrl?: string | null }> },
      index: number,
      container: HTMLElement,
    ) => {
      slideRenders.count += 1;
      const href = presentation.slides[index]?.imageUrl ?? "";
      container.innerHTML =
        `<svg xmlns="http://www.w3.org/2000/svg"><text>Slide body ${index + 1}</text>` +
        `<a href="https://example.com/slide-${index + 1}"><text>More</text></a>` +
        `<image href="${href}"/></svg>`;
    },
  ),
}));

import DocumentPreview, { MAX_EMBEDDED_FONT_CHARS_ACROSS_PAGES } from "../DocumentPreview";
import HtmlPreview from "../HtmlPreview";
import PresentationPreview, {
  MAX_CACHED_SLIDES,
  SlideCanvas,
  parsePresentation,
  scrubPresentationTree,
  type PresentationPreviewData,
} from "../PresentationPreview";
import PreviewLinks from "../PreviewLinks";

function serveBytes(bytes: Uint8Array) {
  invoke.mockImplementation(async (command: string) => {
    if (command !== "read_preview_bytes") throw new Error(`unexpected ${command}`);
    return bytes.slice().buffer;
  });
}

const fetchSpy = vi.fn(async () => {
  throw new Error("fetch must not be called for blob: preview images");
});

beforeEach(() => {
  invoke.mockReset();
  openExternalLink.mockClear();
  docxRenderSpy.mockClear();
  archiveCleanupSpy.mockClear();
  fetchSpy.mockClear();
  slideRenders.count = 0;
  slideRenders.slideCount = 2;
  docxFixture.pages = 3;
  docxFixture.fonts = [];
  vi.stubGlobal("fetch", fetchSpy);
  serveBytes(new Uint8Array([1, 2, 3]));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
});

async function openLinks(): Promise<void> {
  fireEvent.click(await screen.findByRole("button", { name: /Links in this file/ }));
}

describe("DocumentPreview", () => {
  it("shows a page pager and scrolls the host to the chosen page", async () => {
    const scrollTo = vi.fn();
    HTMLElement.prototype.scrollTo = scrollTo as unknown as typeof HTMLElement.prototype.scrollTo;
    render(<DocumentPreview localPath="/drive/a.docx" />);

    expect(await screen.findByText("1 / 3")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getByText("2 / 3")).toBeInTheDocument();
    // Page 2 starts after the frame padding, page 1 (792pt = 1056px) and a gap.
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 16 + 1056 + 16, behavior: "smooth" });
  });

  it("renders one sandboxed iframe per page and scales each page to fit the window", async () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.dataset.testid === "document-scroller" ? 424 : 0;
    });
    const { container } = render(<DocumentPreview localPath="/drive/a.docx" />);

    // 816px page + 2 × 16px padding = 848px, fitted into 424px -> scale(0.5).
    await waitFor(() =>
      expect(container.querySelector("iframe")?.style.transform).toBe("scale(0.5)"),
    );
    const frames = Array.from(container.querySelectorAll("iframe"));
    expect(frames).toHaveLength(3);
    for (const frame of frames) {
      expect(frame.getAttribute("sandbox")).toBe("");
      expect(frame.style.transform).toBe("scale(0.5)");
      expect(frame.style.width).toBe("816px");
      expect(frame.parentElement?.style.width).toBe("408px");
    }
  });

  it("binds docx-preview options.h to the offscreen document instead of window.document", async () => {
    const { container } = render(<DocumentPreview localPath="/drive/a.docx" />);
    await waitFor(() => expect(container.querySelector("iframe")).not.toBeNull());
    const options = docxRenderSpy.mock.calls[0]?.[0] as
      | { h?: (elem: unknown) => Node }
      | undefined;
    expect(typeof options?.h).toBe("function");
    const created = options?.h?.({ tagName: "div", className: "probe" });
    expect(created).toBeInstanceOf(Node);
    expect(created?.ownerDocument).not.toBe(document);
  });

  it("keeps list tabs and vector pictures, and isolates each page frame", async () => {
    const { container } = render(<DocumentPreview localPath="/drive/a.docx" />);
    await waitFor(() => expect(container.querySelector("iframe")).not.toBeNull());
    const frame = container.querySelector("iframe") as HTMLIFrameElement;
    const srcDoc = frame.getAttribute("srcdoc") ?? "";

    expect(frame.getAttribute("sandbox")).toBe("");
    expect(srcDoc).toContain(`".\\9"`);
    expect(srcDoc).toContain(`src="${SVG_PICTURE}"`);
    expect(srcDoc).not.toContain("https://example.com/terms");
  });

  it("lists the document's links and opens one outside the app", async () => {
    render(<DocumentPreview localPath="/drive/a.docx" />);
    await openLinks();
    fireEvent.click(screen.getByRole("button", { name: /Terms/ }));
    expect(openExternalLink).toHaveBeenCalledWith("https://example.com/terms");
  });

  it("hands focus back to the host after a click inside a page frame", async () => {
    const { container } = render(<DocumentPreview localPath="/drive/a.docx" />);
    await waitFor(() => expect(container.querySelector("iframe")).not.toBeNull());
    const frame = container.querySelector("iframe") as HTMLIFrameElement;
    // A later commit (the frame's load) means the host's effects have run.
    await waitFor(() => expect(frame).toHaveClass("opacity-100"));
    const scroller = screen.getByTestId("document-scroller");

    // All the parent sees of a press or a drag inside a sandboxed frame: focus
    // moves into the frame and the window blurs. The frame's pointer events
    // never reach the parent, so no release follows.
    act(() => {
      frame.focus();
      window.dispatchEvent(new Event("blur"));
    });
    expect(document.activeElement).toBe(frame);
    await waitFor(() => expect(document.activeElement).toBe(scroller));
  });

  it("drops embedded fonts whose copies across page frames exceed the budget", async () => {
    docxFixture.pages = 40;
    // The small font fits 40 times over; 40 copies of the large one do not.
    docxFixture.fonts = [2_000, 1_000_000];
    const { container } = render(<DocumentPreview localPath="/drive/a.docx" />);
    await waitFor(() => expect(container.querySelector("iframe")).not.toBeNull());

    const frames = Array.from(container.querySelectorAll("iframe"));
    expect(frames.length).toBeGreaterThan(0);
    for (const frame of frames) {
      const srcDoc = frame.getAttribute("srcdoc") ?? "";
      expect(srcDoc).toContain(`font-family: "Embedded0"`);
      expect(srcDoc).not.toContain("Embedded1");
      // A page's share of the budget, not the font size times the page count.
      expect(srcDoc.length).toBeLessThan(
        MAX_EMBEDDED_FONT_CHARS_ACROSS_PAGES / docxFixture.pages + 50_000,
      );
    }
  });

  it("keeps embedded fonts that fit the budget on every page", async () => {
    docxFixture.fonts = [1_000_000];
    const { container } = render(<DocumentPreview localPath="/drive/a.docx" />);
    await waitFor(() => expect(container.querySelectorAll("iframe")).toHaveLength(3));
    for (const frame of Array.from(container.querySelectorAll("iframe"))) {
      expect(frame.getAttribute("srcdoc")).toContain("data:application/octet-stream;base64,AAAA");
    }
  });

  it("fades a remounted page frame in on its own load and keeps one observer per page", async () => {
    type Callback = (entries: Array<{ isIntersecting: boolean }>) => void;
    const observers: Array<{ callback: Callback; element?: Element }> = [];
    class FakeIntersectionObserver {
      private readonly entry: { callback: Callback; element?: Element };
      constructor(callback: Callback) {
        this.entry = { callback };
        observers.push(this.entry);
      }
      observe(element: Element) {
        this.entry.element = element;
      }
      disconnect() {}
      unobserve() {}
      takeRecords() {
        return [];
      }
    }
    vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);

    const { container } = render(<DocumentPreview localPath="/drive/a.docx" />);
    await screen.findByText("1 / 3");
    const wrapper = container.querySelector('[data-page-wrapper="1"]') as HTMLElement;
    const observerFor = () => {
      const found = observers.filter((entry) => entry.element === wrapper);
      return found[found.length - 1];
    };
    const frameIn = () => wrapper.querySelector("iframe");
    await waitFor(() => expect(observerFor()).toBeDefined());

    act(() => observerFor().callback([{ isIntersecting: true }]));
    fireEvent.load(frameIn() as HTMLIFrameElement);
    expect(frameIn()).toHaveClass("opacity-100");

    // Scrolled far away (frame released), then back: hidden until it loads.
    act(() => observerFor().callback([{ isIntersecting: false }]));
    expect(frameIn()).toBeNull();
    act(() => observerFor().callback([{ isIntersecting: true }]));
    expect(frameIn()).toHaveClass("opacity-0");
    await waitFor(() => expect(frameIn()).toHaveClass("opacity-100"));

    // Changing the current page does not rebuild the observers.
    const before = observers.length;
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getByText("2 / 3")).toBeInTheDocument();
    expect(observers.length).toBe(before);
  });
});

describe("HtmlPreview", () => {
  it("lists the page's links instead of letting the frame navigate to them", async () => {
    serveBytes(
      new TextEncoder().encode(`<p>Read <a href="https://example.com/doc">the docs</a></p>`),
    );
    const { container } = render(<HtmlPreview localPath="/drive/a.html" filename="a.html" />);

    await waitFor(() => expect(container.querySelector("iframe")).not.toBeNull());
    expect(container.querySelector("iframe")?.getAttribute("srcdoc")).not.toContain(
      "https://example.com/doc",
    );
    await openLinks();
    fireEvent.click(screen.getByRole("button", { name: /the docs/ }));
    expect(openExternalLink).toHaveBeenCalledWith("https://example.com/doc");
  });

  it("hands focus back to the host after a click in the page so Escape reaches the viewer", async () => {
    serveBytes(new TextEncoder().encode(`<p>Scrollable page</p>`));
    const { container } = render(<HtmlPreview localPath="/drive/a.html" filename="a.html" />);
    await waitFor(() => expect(container.querySelector("iframe")).not.toBeNull());
    const frame = container.querySelector("iframe") as HTMLIFrameElement;
    const host = screen.getByTestId("html-preview-host");
    expect(host).toContainElement(frame);
    // A later commit (the frame's load) means the host's effects have run.
    await waitFor(() => expect(frame).toHaveClass("opacity-100"));

    act(() => {
      frame.focus();
      window.dispatchEvent(new Event("blur"));
    });
    await waitFor(() => expect(document.activeElement).toBe(host));

    // Keys now go to the host and bubble to the viewer's window listener.
    const viewerKeyDown = vi.fn();
    window.addEventListener("keydown", viewerKeyDown);
    try {
      fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
      expect(viewerKeyDown).toHaveBeenCalledWith(expect.objectContaining({ key: "Escape" }));
    } finally {
      window.removeEventListener("keydown", viewerKeyDown);
    }
  });

  it("resets frameReady when localPath changes", async () => {
    serveBytes(new TextEncoder().encode(`<p>First</p>`));
    const { container, rerender } = render(
      <HtmlPreview localPath="/drive/a.html" filename="a.html" />,
    );
    await waitFor(() => expect(container.querySelector("iframe")).toHaveClass("opacity-100"));
    const firstFrame = container.querySelector("iframe");

    // Record the class list of the replacement iframe the moment React inserts
    // it (before jsdom fires its automatic `load` event on `srcdoc`).
    const insertedClasses: string[] = [];
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of Array.from(record.addedNodes)) {
          if (node instanceof HTMLElement) {
            const iframe =
              node.tagName === "IFRAME" ? node : node.querySelector("iframe");
            if (iframe) insertedClasses.push(iframe.className);
          }
        }
      }
    });
    observer.observe(container, { childList: true, subtree: true });

    try {
      serveBytes(new TextEncoder().encode(`<p>Second</p>`));
      rerender(<HtmlPreview localPath="/drive/b.html" filename="b.html" />);
      await waitFor(() =>
        expect(container.querySelector("iframe")?.getAttribute("srcdoc")).toContain("Second"),
      );
      expect(container.querySelector("iframe")).not.toBe(firstFrame);
      expect(insertedClasses.length).toBeGreaterThan(0);
      expect(insertedClasses[0]).toContain("opacity-0");
    } finally {
      observer.disconnect();
    }
  });
});

describe("PreviewLinks", () => {
  const sampleLinks = [{ href: "https://example.com/docs", text: "Docs" }];

  it("closes on Escape without propagating to an outer viewer Escape handler", () => {
    const outerKeyDown = vi.fn();
    window.addEventListener("keydown", outerKeyDown);
    try {
      render(<PreviewLinks links={sampleLinks} />);
      const trigger = screen.getByRole("button", { name: /Links in this file/ });
      fireEvent.click(trigger);
      expect(screen.getByRole("list", { name: "Links in this file" })).toBeInTheDocument();

      fireEvent.keyDown(window, { key: "Escape" });
      expect(screen.queryByRole("list", { name: "Links in this file" })).toBeNull();
      expect(outerKeyDown).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", outerKeyDown);
    }
  });

  it("closes on outside click and on window blur", () => {
    render(
      <div>
        <button type="button">Outside</button>
        <PreviewLinks links={sampleLinks} />
      </div>,
    );
    const trigger = screen.getByRole("button", { name: /Links in this file/ });

    fireEvent.click(trigger);
    expect(screen.getByRole("list", { name: "Links in this file" })).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole("button", { name: "Outside" }));
    expect(screen.queryByRole("list", { name: "Links in this file" })).toBeNull();

    fireEvent.click(trigger);
    expect(screen.getByRole("list", { name: "Links in this file" })).toBeInTheDocument();
    act(() => {
      window.dispatchEvent(new Event("blur"));
    });
    expect(screen.queryByRole("list", { name: "Links in this file" })).toBeNull();
  });
});

describe("PresentationPreview", () => {
  it("never lets the slide frame take focus or pointer input", async () => {
    render(<PresentationPreview localPath="/drive/a.pptx" />);
    const frames = await screen.findAllByTitle("Slide 1");
    for (const frame of frames) {
      expect(frame).toHaveAttribute("tabindex", "-1");
      expect(frame).toHaveClass("pointer-events-none");
    }
  });

  it("inlines slide pictures directly from archive without calling fetch and lists links", async () => {
    const { container } = render(<PresentationPreview localPath="/drive/a.pptx" />);
    await openLinks();
    fireEvent.click(screen.getByRole("button", { name: /More/ }));
    expect(openExternalLink).toHaveBeenCalledWith("https://example.com/slide-1");

    const srcDoc = container.querySelector("iframe")?.getAttribute("srcdoc") ?? "";
    expect(srcDoc).toMatch(/href="data:image\/png;base64,/);
    expect(srcDoc).not.toContain("blob:");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("removes color, align, numeric, and font fields outside their expected shape", () => {
    const tree = {
      theme: {
        colors: {
          dark1: '000000"><img src="https://third-party.example/x">',
          accent1: "#4472C4",
        },
        fonts: { major: 'Calibri"; background:url(https://third-party.example)', minor: "Arial" },
      },
      slides: [
        {
          align: 'left"><script>x</script>',
          verticalAlign: "middle",
          fontSize: "14px; color: red",
          lineSpacing: Number.POSITIVE_INFINITY,
          color: { hex: '000000"><img src=x>', alpha: "1); other(" },
          okColor: { hex: "#123456", alpha: 0.5 },
        },
      ],
    };
    scrubPresentationTree(tree);
    expect(tree.theme.colors).not.toHaveProperty("dark1");
    expect(tree.theme.colors.accent1).toBe("#4472C4");
    expect(tree.theme.fonts.major).not.toContain('"');
    expect(tree.theme.fonts.major).not.toContain(":");
    expect(tree.slides[0]).not.toHaveProperty("align");
    expect(tree.slides[0].verticalAlign).toBe("middle");
    expect(tree.slides[0]).not.toHaveProperty("fontSize");
    expect(tree.slides[0]).not.toHaveProperty("lineSpacing");
    expect(tree.slides[0].color).toEqual({ hex: "", alpha: 1 });
    expect(tree.slides[0].okColor).toEqual({ hex: "#123456", alpha: 0.5 });
  });
});

describe("SlideCanvas", () => {
  function deck(renderSlide: PresentationPreviewData["renderSlide"]): PresentationPreviewData {
    return {
      slideCount: 1,
      truncated: false,
      aspectRatio: 16 / 9,
      notes: [""],
      renderSlide,
      dispose: () => undefined,
    };
  }

  it("clears the previous deck's slide while the next one renders", async () => {
    const first = deck(async () => ({ srcDoc: "<p>deck A</p>", links: [] }));
    const { container, rerender } = render(<SlideCanvas data={first} index={0} />);
    await waitFor(() =>
      expect(container.querySelector("iframe")?.getAttribute("srcdoc")).toBe("<p>deck A</p>"),
    );

    const pending = deck(() => new Promise(() => undefined));
    rerender(<SlideCanvas data={pending} index={0} />);
    expect(container.querySelector("iframe")).toBeNull();
  });
});

describe("slide cache", () => {
  it("re-renders a slide whose picture failed to load instead of keeping the gap", async () => {
    let attempts = 0;
    const loader = vi.fn(async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("read failed");
      return new Blob([PNG], { type: "image/png" });
    });
    const data = await parsePresentation(new Uint8Array([1]), new AbortController().signal, {
      blobLoader: loader,
    });

    const first = await data.renderSlide(0);
    expect(first.srcDoc).not.toContain("data:image/png");

    // Not cached: the next visit renders again and gets the picture.
    const second = await data.renderSlide(0);
    expect(second.srcDoc).toMatch(/href="data:image\/png;base64,/);
    expect(slideRenders.count).toBe(2);

    // A whole render is cached.
    await data.renderSlide(0);
    expect(slideRenders.count).toBe(2);
    data.dispose();
    expect(archiveCleanupSpy).toHaveBeenCalledTimes(1);
  });

  it("evicts oldest cached slides once MAX_CACHED_SLIDES is exceeded", async () => {
    slideRenders.slideCount = MAX_CACHED_SLIDES + 3;
    const data = await parsePresentation(new Uint8Array([1]), new AbortController().signal);

    for (let i = 0; i < MAX_CACHED_SLIDES + 2; i += 1) {
      await data.renderSlide(i);
    }
    const rendersBefore = slideRenders.count;
    // Slide 0 was evicted after MAX_CACHED_SLIDES newer slides were rendered.
    await data.renderSlide(0);
    expect(slideRenders.count).toBe(rendersBefore + 1);
    data.dispose();
  });
});
