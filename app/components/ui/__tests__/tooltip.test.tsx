import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

describe("TooltipContent", () => {
  // A tooltip is placed with `position: fixed`. Inside the page it has
  // `@container` cards and a column that slides with a transform around it,
  // and floating-ui and the browser disagree about which of those it is
  // placed in, so it must not be drawn there at all.
  it("is drawn on the body, outside the element its trigger sits in", () => {
    render(
      <div data-testid="card" style={{ containerType: "inline-size", transform: "translateX(12px)" }}>
        <TooltipProvider>
          <Tooltip open>
            <TooltipTrigger>Upload</TooltipTrigger>
            <TooltipContent>Add files to this drive</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </div>,
    );
    const tooltip = screen.getByRole("tooltip");
    expect(tooltip).toHaveTextContent("Add files to this drive");
    expect(screen.getByTestId("card")).not.toContainElement(tooltip);
    expect(tooltip.closest("[data-radix-popper-content-wrapper]")?.parentElement).toBe(document.body);
  });
});
