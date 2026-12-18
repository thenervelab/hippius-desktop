import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

import FilterPills from "../FilterPills";

describe("FilterPills", () => {
  it("gives every filter trigger the shared filter chip look", () => {
    render(
      <FilterPills
        selectedFileExtension={undefined}
        selectedDateRange={undefined}
        selectedFileSizes={[]}
        onFileExtensionChange={vi.fn()}
        onDateRangeChange={vi.fn()}
        onFileSizesChange={vi.fn()}
      />,
    );

    const buttons = [
      screen.getByRole("button", { name: /file type/i }),
      screen.getByRole("button", { name: /^size$/i }),
      screen.getByRole("button", { name: /date range/i }),
    ];

    for (const button of buttons) {
      expect(button).toHaveClass("h-8", "rounded-chip", "border-drive-chip-border", "bg-drive-raised");
      expect(button).toHaveClass("font-mono", "uppercase");
    }
  });
});
