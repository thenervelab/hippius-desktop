import React from "react";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { MarkdownBody } from "../MarkdownPreview";

// 1x1 transparent PNG.
const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

function renderMd(text: string) {
  return render(<MarkdownBody text={text} />).container;
}

describe("MarkdownBody images", () => {
  it.each([
    ["https", "https://tracker.example/pixel.png"],
    ["http", "http://tracker.example/pixel.png"],
    ["protocol-relative", "//tracker.example/pixel.png"],
    ["javascript", "javascript:alert(1)"],
    ["relative path", "./pixel.png"],
  ])("renders no <img> for a %s src and shows the alt text", (_, src) => {
    const container = renderMd(`before ![a pixel](${src}) after`);
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain("a pixel");
    expect(container.innerHTML).not.toContain("tracker.example");
  });

  it("shows a neutral placeholder for a remote image with no alt", () => {
    const container = renderMd("![](https://tracker.example/pixel.png)");
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain("[image]");
  });

  it("does not load a remote reference-style image either", () => {
    const container = renderMd(
      "![logo][1]\n\n[1]: https://tracker.example/logo.png",
    );
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain("logo");
  });

  it("still renders an inline data:image/png picture", () => {
    const container = renderMd(`![dot](${PNG})`);
    const img = container.querySelector("img");
    expect(img).not.toBeNull();
    expect(img?.getAttribute("src")).toBe(PNG);
    expect(img?.getAttribute("alt")).toBe("dot");
  });

  it("does not treat a data: URL of another type as a picture", () => {
    const container = renderMd("![page](data:text/html;base64,PGI+aGk8L2I+)");
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain("page");
  });

  it("keeps http(s) links clickable while flattening javascript: links", () => {
    const container = renderMd(
      "[ok](https://example.com) [bad](javascript:alert(1))",
    );
    const links = container.querySelectorAll("a");
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute("href")).toBe("https://example.com");
    expect(container.textContent).toContain("bad");
  });
});
