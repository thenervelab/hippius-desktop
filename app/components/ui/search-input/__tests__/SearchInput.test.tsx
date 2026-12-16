import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

import SearchInput from "..";

const field = () => screen.getByPlaceholderText("Search this folder");

describe("SearchInput's / key", () => {
  it("goes to the field", () => {
    render(<SearchInput placeholder="Search this folder" />);
    fireEvent.keyDown(document.body, { key: "/" });
    expect(field()).toHaveFocus();
  });

  it("stays a character while typing elsewhere", () => {
    render(
      <>
        <input aria-label="Name" />
        <SearchInput placeholder="Search this folder" />
      </>,
    );
    const name = screen.getByLabelText("Name");
    name.focus();
    fireEvent.keyDown(name, { key: "/" });
    expect(name).toHaveFocus();
  });

  it("leaves a page covered by a dialog alone", () => {
    render(
      <div aria-hidden="true">
        <SearchInput placeholder="Search this folder" />
      </div>,
    );
    fireEvent.keyDown(document.body, { key: "/" });
    expect(field()).not.toHaveFocus();
  });
});
