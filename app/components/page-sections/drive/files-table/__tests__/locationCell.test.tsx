import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";

import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { LocationCell } from "../rowCells";

const row = (over: Partial<FormattedUserFile>) => ({ name: "a", isFolder: false, ...over }) as FormattedUserFile;

describe("LocationCell", () => {
  it("names where the row lives, whole in its tooltip", () => {
    render(<LocationCell file={row({ location: "Camera Uploads / 2026" })} />);
    const cell = screen.getByText("Camera Uploads / 2026");
    expect(cell).toHaveAttribute("title", "Camera Uploads / 2026");
  });

  it("is a dash for a whole drive, which lives nowhere", () => {
    render(<LocationCell file={row({ isFolder: true, isDriveRoot: true })} />);
    expect(screen.getByText("—")).not.toHaveAttribute("title");
  });
});
