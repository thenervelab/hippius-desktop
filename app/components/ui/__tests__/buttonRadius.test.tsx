import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

import { BUTTON_SIZES, BUTTON_VARIANTS, Button } from "../button";

// The older sizes set no radius and the Drive variants leave it to the size,
// so a pair of the two once drew square corners on every sign-in and dialog
// button. `link` has no box and `noStyle` is a bare wrapper.
const boxed = BUTTON_VARIANTS.filter((v) => v !== "link").flatMap((variant) =>
  BUTTON_SIZES.filter((s) => s !== "noStyle").map((size) => [variant, size] as const),
);

describe("Button corners", () => {
  it.each(boxed)("rounds %s at size %s", (variant, size) => {
    render(
      <Button variant={variant} size={size}>
        Go
      </Button>,
    );
    expect(screen.getByRole("button").className).toMatch(/(^|\s)rounded-/);
  });

  it("lets a caller's own radius win", () => {
    render(
      <Button variant="primary" size="auto" className="rounded-full">
        Go
      </Button>,
    );
    expect(screen.getByRole("button")).toHaveClass("rounded-full");
    expect(screen.getByRole("button")).not.toHaveClass("rounded-lg");
  });
});
