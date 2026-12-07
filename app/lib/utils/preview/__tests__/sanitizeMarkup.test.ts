import { describe, expect, it } from "vitest";

import {
  SANDBOXED_PREVIEW_CSP,
  embeddedFontFaceLength,
  sanitizeCss,
  sanitizeDomTree,
  sanitizeHtmlDocument,
  sanitizeHtmlDocumentWithLinks,
  sanitizeSandboxedHtmlDocument,
  sanitizeSvgDocument,
  stripEmbeddedFontFaces,
  withSandboxedPreviewCsp,
  wrapSandboxedPreviewHtml,
} from "@/app/lib/utils/preview/sanitizeMarkup";

/**
 * HTML and SVG are the two formats a synced file can use to run code inside
 * the app's own WebView. The renderers isolate them as well (a `sandbox=""`
 * frame, an inert `<img>`), so these rules are the second of two layers — but
 * they are the layer that does not depend on a WebView honouring an attribute,
 * which is why each one is pinned here.
 */
describe("sanitizeHtmlDocument", () => {
  it("removes script elements, inline and external", () => {
    const out = sanitizeHtmlDocument(
      `<p>hi</p><script>alert(1)</script><script src="https://third-party.example/x.js"></script>`,
    );
    expect(out).not.toContain("<script");
    expect(out).not.toContain("alert(1)");
    expect(out).toContain("hi");
  });

  it("strips every inline event handler", () => {
    const out = sanitizeHtmlDocument(
      `<div onclick="steal()" onmouseover="x()" ONERROR="y()">t</div>`,
    );
    expect(out.toLowerCase()).not.toContain("onclick");
    expect(out.toLowerCase()).not.toContain("onmouseover");
    expect(out.toLowerCase()).not.toContain("onerror");
    expect(out).toContain("t");
  });

  it("drops javascript: and data:text/html hrefs but keeps ordinary links for the host", () => {
    const { html: out, links } = sanitizeHtmlDocumentWithLinks(
      `<a href="javascript:alert(1)">a</a>` +
        `<a href="data:text/html,<script>x</script>">b</a>` +
        `<a href="https://example.com">c</a>` +
        `<a href="mailto:x@example.com">d</a>`,
    );
    expect(out).not.toContain("javascript:");
    expect(out).not.toContain("data:text/html");
    expect(links.map((link) => link.href)).toEqual([
      "https://example.com/",
      "mailto:x@example.com",
    ]);
  });

  it("removes elements that embed another document", () => {
    const out = sanitizeHtmlDocument(
      `<iframe src="https://third-party.example"></iframe>` +
        `<object data="x.swf"></object><embed src="x">` +
        `<base href="https://third-party.example/"><meta http-equiv="refresh" content="0;url=https://third-party.example">` +
        `<link rel="stylesheet" href="https://third-party.example/x.css"><form action="https://third-party.example"></form>`,
    );
    for (const tag of ["<iframe", "<object", "<embed", "<base", "<meta", "<link", "<form"]) {
      expect(out).not.toContain(tag);
    }
  });

  it("strips srcdoc so a nested document cannot bring markup back in", () => {
    const out = sanitizeHtmlDocument(`<div srcdoc="<script>x</script>">t</div>`);
    expect(out).not.toContain("srcdoc");
  });

  it("blocks remote image sources but keeps inline data images", () => {
    // A remote <img> would tell a third party the moment the file is opened.
    const out = sanitizeHtmlDocument(
      `<img src="https://tracker.test/pixel.gif">` +
        `<img src="data:image/png;base64,iVBORw0KGgo=">`,
    );
    expect(out).not.toContain("tracker.test");
    expect(out).toContain("data:image/png");
  });

  it("does not accept a document-typed data: URL in an image slot", () => {
    const out = sanitizeHtmlDocument(`<img src="data:text/html,<script>x</script>">`);
    expect(out).not.toContain("data:text/html");
  });

  it("keeps an inline SVG image on <img> but nowhere else", () => {
    // docx-preview emits Word's vector pictures as data:image/svg+xml on an
    // <img>, which never runs the SVG's script. Other slots stay closed.
    const svg = "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=";
    const out = sanitizeHtmlDocument(
      `<img id="a" src="${svg}"><table id="b" background="${svg}"></table>` +
        `<div id="c" style="background:url(${svg})"></div><img id="d" srcset="${svg} 1x">`,
    );
    const parsed = new DOMParser().parseFromString(out, "text/html");
    expect(parsed.getElementById("a")?.getAttribute("src")).toBe(svg);
    expect(parsed.getElementById("b")?.hasAttribute("background")).toBe(false);
    expect(parsed.getElementById("c")?.getAttribute("style")).not.toContain("svg+xml");
    expect(parsed.getElementById("d")?.hasAttribute("srcset")).toBe(false);
  });

  it("keeps an inline SVG image on an SVG <image>", () => {
    const doc = document.implementation.createHTMLDocument("");
    const root = doc.createElement("div");
    const svg = "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=";
    root.innerHTML = `<svg><image href="${svg}"/><image href="data:text/html,x"/></svg>`;
    sanitizeDomTree(root);
    const images = Array.from(root.querySelectorAll("image"));
    expect(images[0].getAttribute("href")).toBe(svg);
    expect(images[1].hasAttribute("href")).toBe(false);
  });

  it("takes external links out of the page and returns them for the host", () => {
    // Inside the sandboxed frame a followed link would navigate the frame to
    // the remote page; the host lists them and opens them outside the app.
    const { html, links } = sanitizeHtmlDocumentWithLinks(
      `<a href="https://example.com/a">  Example\n  site </a>` +
        `<a href="https://example.com/a">again</a>` +
        `<a href="mailto:x@example.com">mail</a>` +
        `<a href="#section">jump</a>` +
        `<a href="javascript:alert(1)">bad</a>` +
        `<map><area href="https://example.com/area"></map>`,
    );
    expect(links).toEqual([
      { href: "https://example.com/a", text: "Example site" },
      { href: "mailto:x@example.com", text: "mail" },
      { href: "https://example.com/area", text: "" },
    ]);
    const parsed = new DOMParser().parseFromString(html, "text/html");
    const hrefs = Array.from(parsed.querySelectorAll("[href]"), (el) => el.getAttribute("href"));
    expect(hrefs).toEqual(["#section"]);
    expect(parsed.body.textContent).toContain("Example");
  });

  it("keeps styling but neutralises remote CSS references", () => {
    const out = sanitizeHtmlDocument(
      `<style>@import url("https://third-party.example/x.css"); body{background:url(https://tracker.test/p.png);color:red}</style>`,
    );
    expect(out).not.toContain("@import");
    expect(out).not.toContain("tracker.test");
    expect(out).toContain("color:red");
  });

  it("sanitises a style attribute the same way as a style element", () => {
    const out = sanitizeHtmlDocument(
      `<div style="background:url(https://tracker.test/p.png);color:blue">t</div>`,
    );
    expect(out).not.toContain("tracker.test");
    expect(out).toContain("color:blue");
  });

  it("returns markup for ordinary content so a real page still renders", () => {
    const out = sanitizeHtmlDocument(
      `<html><head><title>T</title></head><body><h1>Head</h1><p>Body</p></body></html>`,
    );
    expect(out).toContain("Head");
    expect(out).toContain("Body");
  });
});

describe("sanitizeCss", () => {
  it("keeps an inline data: url and drops every remote one", () => {
    expect(sanitizeCss("a{background:url(data:image/png;base64,AAA)}")).toContain("data:image/png");
    expect(sanitizeCss("a{background:url('https://x.test/a.png')}")).toContain("none");
    expect(sanitizeCss("a{background:url(//x.test/a.png)}")).not.toContain("x.test");
  });

  it("neutralises CSS comments, hex escapes, image-set(), and src() references", () => {
    expect(sanitizeCss("@\\69 mport url('https://third-party.example/a.css');")).not.toContain("third-party.example");
    expect(sanitizeCss('@import "https://third-party.example/a;b.css"; body{color:red}')).toBe(
      " body{color:red}",
    );
    expect(sanitizeCss("body{background:\\75 rl(/**/https://tracker.test/p.png)}")).not.toContain(
      "tracker.test",
    );
    expect(
      sanitizeCss("body{background:image-set('https://tracker.test/a.png' 1x);color:red}"),
    ).toBe("body{background:none;color:red}");
    expect(
      sanitizeCss(
        "body{background:image-set(url('https://tracker.test/a.png') 1x, url('https://tracker.test/b.png') 2x);color:green}",
      ),
    ).toBe("body{background:none;color:green}");
    expect(sanitizeCss("body{background:src('https://tracker.test/a.png')}")).not.toContain(
      "tracker.test",
    );
    expect(
      sanitizeCss(`body{background:url("https://tracker.test/a)b.png");color:blue}`),
    ).toBe("body{background:none;color:blue}");
  });

  it("keeps the tab escape docx-preview puts after a list marker", () => {
    // docx-preview's numbering rule, verbatim in shape: without the \9 the
    // marker runs straight into the item text ("1.Item").
    const rule = `p.docx-num-1-0:before { content: "%1."counter(docx-num-1-0, decimal)".\\9"; }`;
    expect(sanitizeCss(rule)).toContain(`".\\9"`);
    expect(sanitizeCss(`a:before{content:"x\\a y\\d\\20 z"}`)).toBe(
      `a:before{content:"x\\a y\\d\\20 z"}`,
    );
    // Other control code points still go.
    expect(sanitizeCss(`a:before{content:"x\\1 y\\7f z"}`)).toBe(`a:before{content:"xyz"}`);
  });

  it("keeps blob: urls only when the caller is about to inline them", () => {
    const css = `background-image:url("blob:http://localhost/1234")`;
    expect(sanitizeCss(css)).toBe("background-image:none");
    expect(sanitizeCss(css, { allowBlobSubresources: true })).toBe(css);
  });

  it("keeps same-document SVG fragment url(#id) references and prevents </style> closing tags", () => {
    expect(sanitizeCss("path{fill:url(#grad0);clip-path:url(#clip_1)}")).toBe(
      "path{fill:url(#grad0);clip-path:url(#clip_1)}",
    );
    expect(sanitizeCss("path{fill:url(https://third-party.example/x.svg#grad0)}")).toBe("path{fill:none}");
    const escaped = sanitizeCss("body{content:'</st\\79 le><img src=x>'}</style>");
    expect(escaped.toLowerCase()).not.toContain("</style");
    expect(escaped).not.toContain("</");
  });
});

describe("sanitizeDomTree & sandboxed wrappers", () => {
  it("removes template elements, SVG animate/set/feImage, and takes external links out", () => {
    const doc = document.implementation.createHTMLDocument("");
    const root = doc.createElement("div");
    root.innerHTML =
      `<template><script>alert(1)</script></template>` +
      `<svg><animate attributeName="href"/><set/><feImage href="https://tracker.test/x.png"/></svg>` +
      `<a href="https://example.com">ok</a><a href="javascript:alert(1)">bad</a>`;
    const { links } = sanitizeDomTree(root);

    expect(root.querySelector("template")).toBeNull();
    expect(root.querySelector("animate")).toBeNull();
    expect(root.querySelector("set")).toBeNull();
    expect(root.querySelector("feimage")).toBeNull();
    const anchors = Array.from(root.querySelectorAll("a"));
    expect(anchors.some((a) => a.hasAttribute("href"))).toBe(false);
    expect(links).toEqual([{ href: "https://example.com/", text: "ok" }]);
  });

  it("wraps preview markup with a restrictive CSP meta tag", () => {
    const wrapped = wrapSandboxedPreviewHtml({
      baseCss: "body{margin:0}",
      stylesHtml: "<style>p{color:black}</style>",
      bodyHtml: "<p>hello</p>",
    });
    expect(wrapped).toContain(SANDBOXED_PREVIEW_CSP);
    expect(wrapped).toContain("<p>hello</p>");

    const htmlWithCsp = withSandboxedPreviewCsp("<html><head></head><body>hi</body></html>");
    expect(htmlWithCsp).toContain(SANDBOXED_PREVIEW_CSP);

    const attrHead = withSandboxedPreviewCsp('<html data-x="<head>"><body><p>hi</p></body></html>');
    const parsed = new DOMParser().parseFromString(attrHead, "text/html");
    expect(parsed.head.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute("content")).toBe(
      SANDBOXED_PREVIEW_CSP,
    );
    expect(parsed.documentElement.getAttribute("data-x")).toBe("<head>");
  });

  it("preserves same-document SVG <use href='#id'> references while stripping remote ones", () => {
    const doc = document.implementation.createHTMLDocument("");
    const root = doc.createElement("div");
    root.innerHTML =
      `<svg><defs><clipPath id="clip0"></clipPath></defs>` +
      `<use href="#clip0"/><use xlink:href="#clip0"/>` +
      `<use href="https://third-party.example/sprites.svg#icon"/></svg>`;
    sanitizeDomTree(root);

    const uses = Array.from(root.querySelectorAll("use"));
    expect(uses[0].getAttribute("href")).toBe("#clip0");
    expect(uses[1].getAttribute("xlink:href")).toBe("#clip0");
    expect(uses[2].hasAttribute("href")).toBe(false);
  });
});

describe("sanitizeSvgDocument", () => {
  it("removes script from an SVG and returns the rest", () => {
    const out = sanitizeSvgDocument(
      `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect width="10" height="10"/></svg>`,
    );
    expect(out).not.toBeNull();
    expect(out).not.toContain("<script");
    expect(out).toContain("<rect");
  });

  it("strips event handlers on the svg root and its children", () => {
    const out = sanitizeSvgDocument(
      `<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><circle r="5" onclick="x()"/></svg>`,
    );
    expect(out?.toLowerCase()).not.toContain("onload");
    expect(out?.toLowerCase()).not.toContain("onclick");
  });

  it("drops javascript: and remote references", () => {
    const out = sanitizeSvgDocument(
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">` +
        `<a xlink:href="javascript:alert(1)"><text>x</text></a>` +
        `<image href="https://tracker.test/p.png"/></svg>`,
    );
    expect(out).not.toContain("javascript:");
    expect(out).not.toContain("tracker.test");
  });

  it("removes a foreignObject's embedded frame", () => {
    const out = sanitizeSvgDocument(
      `<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><iframe src="https://third-party.example"></iframe></foreignObject></svg>`,
    );
    expect(out).not.toContain("<iframe");
    expect(out).not.toContain("third-party.example");
  });

  it("returns null for bytes that are not an SVG at all", () => {
    // The renderer turns null into an honest error rather than handing
    // unknown markup to the DOM.
    expect(sanitizeSvgDocument("not markup")).toBeNull();
    expect(sanitizeSvgDocument("<html><body>hi</body></html>")).toBeNull();
    expect(sanitizeSvgDocument("<svg><unclosed>")).toBeNull();
  });

  it("strips custom-prefixed XLink hrefs (xl:href) and SMIL animation tags in SVG", () => {
    const out = sanitizeSvgDocument(
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xl="http://www.w3.org/1999/xlink">` +
        `<a xl:href="javascript:alert(1)"><text>bad</text></a>` +
        `<image xl:href="https://tracker.test/p.png"/>` +
        `<use xl:href="https://third-party.example/s.svg#icon"/>` +
        `<animateTransform attributeName="transform"/>` +
        `<animateMotion path="M0,0"/><mpath href="#p"/><discard begin="0s"/>` +
        `<rect width="10" height="10"/></svg>`,
    );
    expect(out).not.toBeNull();
    expect(out).not.toContain("javascript:");
    expect(out).not.toContain("tracker.test");
    expect(out).not.toContain("third-party.example");
    for (const tag of ["animateTransform", "animateMotion", "mpath", "discard"]) {
      expect(out?.toLowerCase()).not.toContain(`<${tag.toLowerCase()}`);
    }
    expect(out).toContain("<rect");
  });
});

describe("hardening regressions (CSS escapes, data allowlist, MathML, XLink, links)", () => {
  it("strips CSS line continuations inside @import and url()", () => {
    expect(sanitizeCss("@imp\\\nort url('https://third-party.example/a.css');")).not.toContain("third-party.example");
    expect(sanitizeCss("@imp\\\r\nort 'https://third-party.example/b.css';")).not.toContain("third-party.example");
    expect(
      sanitizeCss('body{background:url("data:text/\\\nhtml,<script>x</script>")}'),
    ).toBe("body{background:none}");
    expect(
      sanitizeCss('body{background:url("data:image/\\\fsvg+xml;base64,PHN2Zz48L3N2Zz4=")}'),
    ).toBe("body{background:none}");
  });

  it("judges an escaped \\2f MIME type inside CSS url() by its decoded value", () => {
    expect(
      sanitizeCss('div{background:url("data:image\\2f svg+xml;base64,PHN2Zz48L3N2Zz4=")}'),
    ).toBe("div{background:none}");
    expect(
      sanitizeCss('div{background:url("data:text\\2f html,<script>alert(1)</script>")}'),
    ).toBe("div{background:none}");
    expect(
      sanitizeCss('div{background:url("data:application\\2f xhtml+xml,<html></html>")}'),
    ).toBe("div{background:none}");
    expect(
      sanitizeCss('div{background:url("data:image\\/svg+xml;base64,PHN2Zz48L3N2Zz4=")}'),
    ).toBe("div{background:none}");
  });

  it("enforces a strict data: MIME allowlist and strips ASCII tabs/newlines before scheme checks", () => {
    const out = sanitizeHtmlDocument(
      `<img id="xhtml" src="data:application/xhtml+xml,<html/>">` +
        `<img id="plain" src="data:text/plain,hi">` +
        `<img id="empty" src="data:,hi">` +
        `<img id="tabhtml" src="data:text&#9;/html,<script>x</script>">` +
        `<img id="nlhtml" src="data:text&#10;/html,<script>x</script>">` +
        `<a id="tabjs" href="java&#9;script:alert(1)">bad</a>` +
        `<img id="fontattr" src="data:font/woff2;base64,AAA">` +
        `<img id="png" src="data:image/png;base64,AAA">`,
    );
    const parsed = new DOMParser().parseFromString(out, "text/html");
    for (const id of ["xhtml", "plain", "empty", "tabhtml", "nlhtml", "fontattr"]) {
      expect(parsed.getElementById(id)?.hasAttribute("src")).toBe(false);
    }
    expect(parsed.getElementById("tabjs")?.hasAttribute("href")).toBe(false);
    expect(parsed.getElementById("png")?.getAttribute("src")).toBe("data:image/png;base64,AAA");
    // Fonts remain allowed in CSS url() for embedded DOCX @font-face rules.
    expect(sanitizeCss("@font-face{src:url(data:font/woff2;base64,AAA)}")).toContain(
      "data:font/woff2;base64,AAA",
    );
    expect(sanitizeCss("body{background:url(data:application/xhtml+xml;base64,AAA)}")).toBe(
      "body{background:none}",
    );
  });

  it("strips external hrefs from MathML and every non-subresource element", () => {
    const { html, links } = sanitizeHtmlDocumentWithLinks(
      `<math href="https://third-party.example/math"><mtext href="https://third-party.example/inner">x</mtext></math>` +
        `<div href="https://third-party.example/div">d</div>` +
        `<math href="#eq1"><mi>y</mi></math>`,
    );
    const parsed = new DOMParser().parseFromString(html, "text/html");
    const hrefs = Array.from(parsed.querySelectorAll("[href]"), (el) => el.getAttribute("href"));
    expect(hrefs).toEqual(["#eq1"]);
    expect(links.map((link) => link.href)).toEqual([
      "https://third-party.example/math",
      "https://third-party.example/inner",
      "https://third-party.example/div",
    ]);
  });

  it("removes SVG SMIL tags (animateTransform, animateMotion, mpath, discard) in HTML trees", () => {
    const out = sanitizeHtmlDocument(
      `<svg><animateTransform/><animateMotion/><mpath/><discard/><rect/></svg>`,
    );
    for (const tag of ["animatetransform", "animatemotion", "mpath", "discard"]) {
      expect(out.toLowerCase()).not.toContain(`<${tag}`);
    }
    expect(out.toLowerCase()).toContain("<rect");
  });

  it("rejects malformed external URLs and strips bidi/control chars from link text", () => {
    const { html, links } = sanitizeHtmlDocumentWithLinks(
      `<a href="http:foo">no-slashes</a>` +
        `<a href="https:">bare-scheme</a>` +
        `<a href="http:///foo">triple-slash</a>` +
        `<a href="mailto:">empty-mail</a>` +
        `<a href="https://example.com/pay">Safe\u202Eplain\u202C\u2066\u200F\u0007 link</a>`,
    );
    const parsed = new DOMParser().parseFromString(html, "text/html");
    expect(parsed.querySelectorAll("[href]")).toHaveLength(0);
    expect(links).toEqual([
      { href: "https://example.com/pay", text: "Safeplain link" },
    ]);
  });

  it("sanitizes and injects CSP in a single pass with sanitizeSandboxedHtmlDocument", () => {
    const { srcDoc, links } = sanitizeSandboxedHtmlDocument(
      `<html><head></head><body><script>alert(1)</script><a href="https://example.com/docs">Docs</a></body></html>`,
    );
    expect(srcDoc).toContain(SANDBOXED_PREVIEW_CSP);
    expect(srcDoc).not.toContain("<script");
    expect(srcDoc).not.toContain("https://example.com/docs");
    expect(links).toEqual([{ href: "https://example.com/docs", text: "Docs" }]);
  });
});

describe("embedded fonts", () => {
  const octetFace =
    '@font-face{font-family:"Doc";src:url(data:application/octet-stream;base64,AAAA)}';

  it("keeps font data URLs only inside @font-face, where the src descriptor takes them", () => {
    expect(sanitizeCss(octetFace)).toBe(octetFace);
    expect(sanitizeCss(`@media print{${octetFace}}`)).toContain(
      "data:application/octet-stream;base64,AAAA",
    );
    expect(sanitizeCss("p{background:url(data:application/octet-stream;base64,AAAA)}")).toBe(
      "p{background:none}",
    );
    expect(sanitizeCss("p{background:url(data:font/woff2;base64,AAAA)}")).toBe(
      "p{background:none}",
    );
    // A rule after a font-face block is judged on its own.
    expect(
      sanitizeCss(`${octetFace}p{cursor:url(data:application/octet-stream;base64,BBBB)}`),
    ).toBe(`${octetFace}p{cursor:none}`);
  });

  it("keeps Word's obfuscated font content type only inside @font-face", () => {
    const mime = "application/vnd.openxmlformats-officedocument.obfuscatedFont";
    const face = `@font-face{font-family:"Doc";src:url(data:${mime};base64,AAAA)}`;
    // The type is matched without regard to case, as Word writes it in camel case.
    expect(sanitizeCss(face)).toBe(face);
    expect(sanitizeCss(face.replace(mime, mime.toLowerCase()))).toBe(
      face.replace(mime, mime.toLowerCase()),
    );
    expect(sanitizeCss(`p{background:url(data:${mime};base64,AAAA)}`)).toBe(
      "p{background:none}",
    );
    expect(sanitizeCss(`p{cursor:url(data:${mime};base64,AAAA)}`)).toBe("p{cursor:none}");
  });

  it("measures and removes only the @font-face rules that carry inline font data", () => {
    const localFace = '@font-face{font-family:"Local";src:local("Arial")}';
    const css = `${octetFace}${localFace}p{color:red}`;
    expect(embeddedFontFaceLength(css)).toBe(octetFace.length);
    expect(stripEmbeddedFontFaces(css)).toBe(`${localFace}p{color:red}`);
    expect(embeddedFontFaceLength("p{color:red}")).toBe(0);
  });
});
