import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const css = readFileSync(join(process.cwd(), "app/components/golden-hippo/golden-hippo.module.css"), "utf8");

// The compact sidebar card's close button sits on the sidebar, not on the
// picture: it takes the theme's icon colour, never the page's ink, which was
// black on the dark sidebar.
describe("the sidebar gift card's close button", () => {
  const rule = (selector: string) => {
    const at = css.lastIndexOf(`${selector} {`);
    expect(at, selector).toBeGreaterThan(-1);
    return css.slice(at, css.indexOf("}", at));
  };

  it("follows the theme", () => {
    expect(rule(".side .artClose")).toContain("color: var(--drive-icon)");
    expect(rule(".side .artClose")).not.toContain("inherit");
    expect(rule(".side .artClose:hover")).toContain("var(--drive-text)");
  });

  it("is a 24px target with a visible focus ring", () => {
    expect(rule(".side .artClose")).toMatch(/width: 24px;[\s\S]*height: 24px;/);
    expect(rule(".side .artClose:focus-visible")).toContain("outline: 2px solid var(--drive-accent)");
  });
});
