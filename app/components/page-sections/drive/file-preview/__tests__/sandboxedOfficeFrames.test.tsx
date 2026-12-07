import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The host-side behaviour of the sandboxed Office and HTML previews: what the
 * viewer can still do around a frame it can neither script nor measure —
 * page pager, fit-to-width, keyboard focus, and following links.
 *
 * docx-preview and pptx-viewer are replaced by stand-ins that emit the same
 * DOM shapes the real libraries do (page `section.docx` with its paper size in
 * inline style, list-marker CSS ending in `\9`, `data:image/svg+xml` pictures,
 * SVG slides with `blob:` images and links), so these run without fixtures.
 */
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke, convertFileSrc: (p: string) => p }));

const openExternalLink = vi.hoisted(() => vi.fn<(url: string) => Promise<void>>(async () => undefined));
vi.mock("@/app/lib/utils/tauri", () => ({ openExternalLink }));

const SVG_PICTURE = "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=";
const LIST_TAB_RULE = `p.docx-num-1-0:before { content: "%1."counter(docx-num-1-0, decimal)".\\9"; }`;

vi.mock("docx-preview", () => ({
  renderAsync: vi.fn(async (_bytes: Uint8Array, body: HTMLElement, styles: HTMLElement) => {
    const doc = body.ownerDocument;
    const style = doc.createElement("style");
    style.textContent = LIST_TAB_RULE;
    styles.appendChild(style);
    const wrapper = doc.createElement("div");
    wrapper.className = "docx-wrapper";
    for (let page = 1; page <= 3; page += 1) {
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
  }),
}));

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const slideRenders = vi.hoisted(() => ({ count: 0 }));

vi.mock("pptx-viewer", () => ({
  loadPresentation: vi.fn(async () => ({
    slideSize: { width: 960, height: 540 },
    slides: [{ notes: "" }, { notes: "" }],
    cleanup: vi.fn(),
  })),
  renderSlideToElement: vi.fn((_p: unknown, index: number, container: HTMLElement) => {
    slideRenders.count += 1;
    container.innerHTML =
      `<svg xmlns="http://www.w3.org/2000/svg"><text>Slide body ${index + 1}</text>` +
      `<a href="https://example.com/slide-${index + 1}"><text>More</text></a>` +
      `<image href="blob:http://localhost/picture"/></svg>`;
  }),
}));

import DocumentPreview from "../DocumentPreview";
import HtmlPreview from "../HtmlPreview";
import PresentationPreview, {
  SlideCanvas,
  parsePresentation,
  type PresentationPreviewData,
} from "../PresentationPreview";

function serveBytes(bytes: Uint8Array) {
  invoke.mockImplementation(async (command: string) => {
    if (command !== "read_preview_bytes") throw new Error(`unexpected ${command}`);
    return bytes.slice().buffer;
  });
}

const fetchBlob = vi.fn(async () => ({
  blob: async () => new Blob([PNG], { type: "image/png" }),
}));

beforeEach(() => {
  invoke.mockReset();
  openExternalLink.mockClear();
  fetchBlob.mockClear();
  slideRenders.count = 0;
  vi.stubGlobal("fetch", fetchBlob);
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

  it("fits the pages to the window's width by scaling the frame", async () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.dataset.testid === "document-scroller" ? 424 : 0;
    });
    const { container } = render(<DocumentPreview localPath="/drive/a.docx" />);

    // 816px page + 2 × 16px padding = 848px, fitted into 424px.
    await waitFor(() =>
      expect(container.querySelector("iframe")?.style.transform).toBe("scale(0.5)"),
    );
    const frame = container.querySelector("iframe") as HTMLIFrameElement;
    expect(frame.style.width).toBe("848px");
    expect(frame.parentElement?.style.width).toBe("424px");
  });

  it("keeps list tabs and vector pictures, and isolates the frame", async () => {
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

  it("hands focus back to the viewer when the frame takes it", async () => {
    const { container } = render(<DocumentPreview localPath="/drive/a.docx" />);
    // Wait for the frame's own load to have been handled, so nothing it does
    // afterwards can move focus under the assertions below.
    await waitFor(() =>
      expect(container.querySelector("iframe")).toHaveClass("opacity-100"),
    );
    const frame = container.querySelector("iframe") as HTMLIFrameElement;
    const scroller = screen.getByTestId("document-scroller");

    // A click in the frame: focus moves into it and this window blurs.
    act(() => frame.focus());
    expect(document.activeElement).toBe(frame);
    act(() => {
      window.dispatchEvent(new Event("blur"));
    });
    // Key presses now reach the viewer's window listener (Escape, arrows).
    // Awaited on the exact condition: the hook defers one task by design.
    await waitFor(() => expect(document.activeElement).toBe(scroller));
  });
});

describe("HtmlPreview", () => {
  it("lists the page's links instead of letting the frame navigate to them", async () => {
    serveBytes(new TextEncoder().encode(`<p>Read <a href="https://example.com/doc">the docs</a></p>`));
    const { container } = render(<HtmlPreview localPath="/drive/a.html" filename="a.html" />);

    await waitFor(() => expect(container.querySelector("iframe")).not.toBeNull());
    expect(container.querySelector("iframe")?.getAttribute("srcdoc")).not.toContain(
      "https://example.com/doc",
    );
    await openLinks();
    fireEvent.click(screen.getByRole("button", { name: /the docs/ }));
    expect(openExternalLink).toHaveBeenCalledWith("https://example.com/doc");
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

  it("inlines slide pictures and lists the current slide's links", async () => {
    const { container } = render(<PresentationPreview localPath="/drive/a.pptx" />);
    await openLinks();
    fireEvent.click(screen.getByRole("button", { name: /More/ }));
    expect(openExternalLink).toHaveBeenCalledWith("https://example.com/slide-1");

    const srcDoc = container.querySelector("iframe")?.getAttribute("srcdoc") ?? "";
    expect(srcDoc).toMatch(/href="data:image\/png;base64,/);
    expect(srcDoc).not.toContain("blob:");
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
    fetchBlob.mockImplementationOnce(async () => {
      throw new Error("read failed");
    });
    const data = await parsePresentation(new Uint8Array([1]), new AbortController().signal);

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
  });
});
