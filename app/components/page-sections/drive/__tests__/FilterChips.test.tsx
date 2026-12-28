import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

import FilterChips from "../filter-chips";
import type { ActiveFilter } from "../filter-chips";
import { FILTER_CHIP_APPLIED } from "@/components/ui/filter-chips";

describe("FilterChips", () => {
  it("draws applied filters as the Drive chip with a remove button", () => {
    const filters: ActiveFilter[] = [
      {
        type: "dateRange",
        value: "last7days",
        label: "Date",
        displayValue: "Last 7 days",
      },
    ];

    render(<FilterChips filters={filters} onRemoveFilter={vi.fn()} />);

    const label = screen.getByText("Date");
    const chip = label.closest("div");
    const closeButton = screen.getByRole("button", { name: "Remove Date filter" });

    expect(chip).not.toBeNull();
    if (!chip) return;

    // The shared applied-chip style (7px radius, chip border, raised
    // surface); its label stays Geist, not mono capitals.
    expect(chip).toHaveClass(...FILTER_CHIP_APPLIED.split(" "));
    expect(chip).toHaveClass("rounded-chip", "border-drive-chip-border", "bg-drive-raised");
    expect(chip).not.toHaveClass("uppercase");
    expect(chip).toHaveTextContent("DateLast 7 days");
    expect(closeButton).toHaveClass("rounded-full");
  });
});
