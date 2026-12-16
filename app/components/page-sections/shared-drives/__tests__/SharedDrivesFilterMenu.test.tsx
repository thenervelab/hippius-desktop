import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

import SharedDrivesFilterMenu, { type SharedDrivesFilterOption } from "../SharedDrivesFilterMenu";

const OPTIONS = [
  { value: "all", label: "All", count: 3 },
  { value: "with-you", label: "Shared with me", count: 2 },
  { value: "by-you", label: "Shared by me" },
] satisfies SharedDrivesFilterOption[];

describe("SharedDrivesFilterMenu", () => {
  it("names the choice, counts each row it can, and answers with the one picked", async () => {
    const onChange = vi.fn();
    render(<SharedDrivesFilterMenu options={OPTIONS} value={OPTIONS[0].value} onChange={onChange} />);
    const pill = screen.getByRole("button", { name: "Filter shared drives: All" });
    fireEvent.keyDown(pill, { key: "Enter" });
    expect(await screen.findByRole("menuitemradio", { name: "All (3)" })).toBeChecked();
    // A list that could not be loaded says no count, not zero.
    expect(screen.getByRole("menuitemradio", { name: "Shared by me" })).not.toBeChecked();
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Shared with me (2)" }));
    expect(onChange).toHaveBeenCalledWith("with-you");
  });

  it("shows the first choice when the one asked for is not offered", () => {
    render(<SharedDrivesFilterMenu options={OPTIONS} value={"gone" as never} onChange={vi.fn()} />);
    expect(screen.getByTestId("shared-drives-filter")).toHaveTextContent("All");
  });
});
