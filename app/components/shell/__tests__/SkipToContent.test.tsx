import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

import SkipToContent, { MAIN_CONTENT_ID } from "../SkipToContent";

describe("Skip to content", () => {
  it("moves focus past the sidebar and top bar to the page", () => {
    render(
      <>
        <SkipToContent />
        <nav>
          <button>Overview</button>
        </nav>
        <main id={MAIN_CONTENT_ID} tabIndex={-1}>
          Page
        </main>
      </>,
    );
    const link = screen.getByRole("link", { name: "Skip to content" });
    fireEvent.click(link);
    expect(screen.getByRole("main")).toHaveFocus();
    // The jump is done by focus, so no "#main-content" is left in the URL.
    expect(window.location.hash).toBe("");
  });
});
