import { render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * End-to-end isolation tests against the REAL `pptx-viewer` and `docx-preview`
 * libraries using minimal in-memory OOXML ZIP archives synthesized in this
 * file (zero external fixture files required).
 */
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke, convertFileSrc: (p: string) => p }));

import DocumentPreview from "../DocumentPreview";
import { parsePresentation } from "../PresentationPreview";

// ---------------------------------------------------------------------------
// Minimal pure-TS STORED-mode ZIP builder (CRC-32 + local/central headers)
// ---------------------------------------------------------------------------
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZip(entries: Record<string, string | Uint8Array>): Uint8Array {
  const encoder = new TextEncoder();
  const localChunks: Uint8Array[] = [];
  const centralChunks: Uint8Array[] = [];
  let offset = 0;

  for (const [name, raw] of Object.entries(entries)) {
    const nameBytes = encoder.encode(name);
    const data = typeof raw === "string" ? encoder.encode(raw) : raw;
    const checksum = crc32(data);

    const local = new Uint8Array(30 + nameBytes.length + data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, 0, true); // stored
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(data, 30 + nameBytes.length);
    localChunks.push(local);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, 0, true);
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    centralChunks.push(central);

    offset += local.length;
  }

  const centralSize = centralChunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, Object.keys(entries).length, true);
  ev.setUint16(10, Object.keys(entries).length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);

  const total = offset + centralSize + eocd.length;
  const out = new Uint8Array(total);
  let cursor = 0;
  for (const chunk of [...localChunks, ...centralChunks, eocd]) {
    out.set(chunk, cursor);
    cursor += chunk.length;
  }
  return out;
}

// 1x1 transparent PNG
const TINY_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

function buildMinimalPptxFixture(): Uint8Array {
  return buildZip({
    "[Content_Types].xml":
      `<?xml version="1.0" encoding="UTF-8"?>` +
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      `<Default Extension="png" ContentType="image/png"/>` +
      `<Default Extension="ttf" ContentType="font/ttf"/>` +
      `<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>` +
      `<Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>` +
      `</Types>`,
    "_rels/.rels":
      `<?xml version="1.0" encoding="UTF-8"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>` +
      `</Relationships>`,
    "ppt/presentation.xml":
      `<?xml version="1.0" encoding="UTF-8"?>` +
      `<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
      `<p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst>` +
      `<p:sldSz cx="9144000" cy="5143500"/>` +
      `</p:presentation>`,
    "ppt/_rels/presentation.xml.rels":
      `<?xml version="1.0" encoding="UTF-8"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>` +
      `</Relationships>`,
    // Presence of ppt/fonts/*.ttf causes `loadPresentation` to inject `<style id="pptx-embedded-fonts">`
    // into `document.head`; `parsePresentation` must NEVER do that.
    "ppt/fonts/EmbeddedFont.ttf": new Uint8Array([0x00, 0x01, 0x00, 0x00, 0x00, 0x00]),
    "ppt/media/image1.png": TINY_PNG,
    "ppt/slides/_rels/slide1.xml.rels":
      `<?xml version="1.0" encoding="UTF-8"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rIdImg1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/>` +
      `</Relationships>`,
    "ppt/slides/slide1.xml":
      `<?xml version="1.0" encoding="UTF-8"?>` +
      `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
      `<p:cSld><p:spTree>` +
      `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
      `<p:grpSpPr/>` +
      // Table cell whose `<a:srgbClr val="...">` holds markup instead of a hex colour
      `<p:graphicFrame>` +
      `<p:nvGraphicFramePr><p:cNvPr id="2" name="Table 1"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>` +
      `<p:xfrm><a:off x="0" y="0"/><a:ext cx="4572000" cy="1828800"/></p:xfrm>` +
      `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">` +
      `<a:tbl><a:tblGrid><a:gridCol w="4572000"/></a:tblGrid>` +
      `<a:tr h="914400"><a:tc><a:txBody><a:bodyPr/><a:p>` +
      `<a:r><a:rPr sz="1800"><a:solidFill>` +
      `<a:srgbClr val="000000&quot;&gt;&lt;img src=&quot;https://third-party.example/x&quot;&gt;&lt;span style=&quot;"/>` +
      `</a:solidFill></a:rPr><a:t>Table Cell Text</a:t></a:r>` +
      `</a:p></a:txBody><a:tcPr/></a:tc></a:tr>` +
      `</a:tbl></a:graphicData></a:graphic></p:graphicFrame>` +
      // Embedded PNG image referenced via slide relationship
      `<p:pic>` +
      `<p:nvPicPr><p:cNvPr id="3" name="Picture 1"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>` +
      `<p:blipFill><a:blip r:embed="rIdImg1"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
      `<p:spPr><a:xfrm><a:off x="4572000" y="0"/><a:ext cx="914400" cy="914400"/></a:xfrm></p:spPr>` +
      `</p:pic>` +
      `</p:spTree></p:cSld></p:sld>`,
  });
}

function buildMinimalTwoPageDocx({ giantPageSize = false } = {}): Uint8Array {
  // 12240 dxa = 612pt = 816px (US Letter). Out of range: 9999999 dxa (~666,666px).
  const pgW = giantPageSize ? "9999999" : "12240";
  const pgH = giantPageSize ? "9999999" : "15840";
  return buildZip({
    "[Content_Types].xml":
      `<?xml version="1.0" encoding="UTF-8"?>` +
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
      `</Types>`,
    "_rels/.rels":
      `<?xml version="1.0" encoding="UTF-8"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
      `</Relationships>`,
    "word/document.xml":
      `<?xml version="1.0" encoding="UTF-8"?>` +
      `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
      `<w:body>` +
      `<w:p><w:r><w:t>First page body</w:t></w:r></w:p>` +
      `<w:p><w:r><w:br w:type="page"/></w:r></w:p>` +
      `<w:p><w:r><w:t>Second page body</w:t></w:r></w:p>` +
      `<w:sectPr><w:pgSz w:w="${pgW}" w:h="${pgH}"/></w:sectPr>` +
      `</w:body></w:document>`,
  });
}

beforeEach(() => {
  invoke.mockReset();
  document.getElementById("pptx-embedded-fonts")?.remove();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.getElementById("pptx-embedded-fonts")?.remove();
});

describe("Real pptx-viewer isolation (synthesized in-memory PPTX)", () => {
  it("skips #pptx-embedded-fonts injection, removes markup from a table srgbClr value before innerHTML, and inlines PNG without fetch", async () => {
    const fetchSpy = vi.fn(async () => {
      throw new Error("fetch('blob:...') must never be called");
    });
    vi.stubGlobal("fetch", fetchSpy);

    // Stub URL.createObjectURL / revokeObjectURL so jsdom runs pptx-viewer's
    // real embedded-font extraction path and we prove both that no
    // `<style id="pptx-embedded-fonts">` enters `document.head` AND that any
    // extracted font object URLs are immediately revoked.
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    let createdCount = 0;
    const createdUrls: string[] = [];
    const revokedUrls: string[] = [];
    URL.createObjectURL = vi.fn(() => {
      const url = `blob:font-${++createdCount}`;
      createdUrls.push(url);
      return url;
    });
    URL.revokeObjectURL = vi.fn((url: string) => {
      revokedUrls.push(url);
    });

    const innerHtmlValues: string[] = [];
    const innerHtmlDescriptor = Object.getOwnPropertyDescriptor(Element.prototype, "innerHTML");
    expect(innerHtmlDescriptor?.set).toBeDefined();
    const originalSet = innerHtmlDescriptor!.set!;
    vi.spyOn(Element.prototype, "innerHTML", "set").mockImplementation(function (
      this: Element,
      value: string,
    ) {
      if (this.tagName.toLowerCase() === "td") {
        innerHtmlValues.push(value);
      }
      originalSet.call(this, value);
    });

    const pptxBytes = buildMinimalPptxFixture();
    try {
      const deck = await parsePresentation(pptxBytes, new AbortController().signal);
      try {
        // (a) Embedded font was parsed by pptx-viewer, revoked immediately, and
        // NEVER injected as `<style id="pptx-embedded-fonts">` into `document.head`.
        expect(createdUrls.length).toBeGreaterThan(0);
        expect(revokedUrls).toEqual(createdUrls);
        expect(document.head.querySelector("#pptx-embedded-fonts")).toBeNull();
        expect(document.getElementById("pptx-embedded-fonts")).toBeNull();
        expect(deck.slideCount).toBe(1);

        const rendered = await deck.renderSlide(0);

        // (b) Table cell `td.innerHTML` received scrubbed content — never the markup from the colour value.
        expect(innerHtmlValues.length).toBeGreaterThan(0);
        for (const html of innerHtmlValues) {
          expect(html).not.toContain("third-party.example");
          expect(html).not.toContain("<img");
        }
        expect(rendered.srcDoc).toContain("Table Cell Text");
        expect(rendered.srcDoc).not.toContain("third-party.example");

        // (c) Embedded PNG image inlined cleanly as `data:image/png;base64,...` with zero `fetch` calls.
        expect(rendered.srcDoc).toMatch(/data:image\/png;base64,/);
        expect(rendered.srcDoc).not.toContain("blob:");
        expect(fetchSpy).not.toHaveBeenCalled();
      } finally {
        deck.dispose();
      }
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });
});

describe("Real docx-preview isolation (synthesized in-memory DOCX)", () => {
  it("renders per-page sandboxed iframes and clamps an out-of-range <w:pgSz>", async () => {
    const docxBytes = buildMinimalTwoPageDocx({ giantPageSize: true });
    invoke.mockImplementation(async (command: string) => {
      if (command !== "read_preview_bytes") throw new Error(`unexpected ${command}`);
      return docxBytes.slice().buffer;
    });

    const { container } = render(<DocumentPreview localPath="/drive/giant.docx" />);
    expect(await screen.findByText("1 / 2")).toBeInTheDocument();

    await waitFor(() =>
      expect(container.querySelectorAll("iframe[sandbox='']")).toHaveLength(2),
    );
    const frames = Array.from(container.querySelectorAll<HTMLIFrameElement>("iframe[sandbox='']"));
    for (const frame of frames) {
      expect(Number.parseFloat(frame.style.width)).toBeLessThanOrEqual(4000);
      expect(Number.parseFloat(frame.style.height)).toBeLessThanOrEqual(4000);
    }
    expect(frames[0].getAttribute("srcdoc")).toContain("First page body");
    expect(frames[1].getAttribute("srcdoc")).toContain("Second page body");
  });
});
