import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { describe, expect, it } from "vitest";

import PageTop from "..";

describe("the top of a page", () => {
  // The top bar shows the name; a second one in the page is what this
  // replaced. Screen readers and the banners' focus still need the heading.
  it("names the page for screen readers only", () => {
    render(<PageTop title="Starred" />);
    expect(screen.getByRole("heading", { level: 1, name: "Starred" })).toHaveClass("sr-only");
  });

  it("keeps the page's own buttons", () => {
    render(<PageTop title="Trash" actions={<button type="button">Empty trash</button>} />);
    expect(screen.getByRole("button", { name: "Empty trash" })).toBeVisible();
  });
});
