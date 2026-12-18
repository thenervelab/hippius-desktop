import { useState } from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

import FolderSearch from "../FolderSearch";

function Harness({ initial = "" }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  return <FolderSearch value={value} onChange={setValue} placeholder="Search this folder" />;
}
const field = () => screen.queryByRole("textbox", { name: "Search this folder" });

describe("FolderSearch", () => {
  it("is an icon that opens the field and puts the caret in it", () => {
    render(<Harness />);
    expect(field()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Search this folder" }));
    expect(field()).toHaveFocus();
  });

  it("opens on the slash key, but not while typing somewhere", () => {
    render(
      <>
        <input aria-label="Other" />
        <Harness />
      </>,
    );
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Other" }), { key: "/" });
    expect(field()).toBeNull();
    fireEvent.keyDown(document.body, { key: "/" });
    expect(field()).toBeInTheDocument();
  });

  it("stays open over a search, and Escape clears it and puts the icon back", () => {
    render(<Harness initial="bud" />);
    const input = field()!;
    fireEvent.blur(input);
    expect(field()).toBeInTheDocument();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(field()).toBeNull();
    expect(screen.getByRole("button", { name: "Search this folder" })).toBeInTheDocument();
  });
});
