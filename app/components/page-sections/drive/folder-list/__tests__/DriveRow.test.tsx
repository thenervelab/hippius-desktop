import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

import DriveRow, { DriveRowFacts, fileCountLabel } from "../DriveRow";

function renderRow(over: Partial<React.ComponentProps<typeof DriveRow>> = {}) {
  const onOpen = vi.fn();
  const onPause = vi.fn();
  render(
    <DriveRow
      name="Work"
      onThisComputer
      onOpen={onOpen}
      action={<button type="button">Leave folder</button>}
      menuItems={[{ icon: null, itemTitle: "Pause syncing", onItemClick: onPause }]}
      {...over}
    />,
  );
  return { onOpen, onPause };
}

describe("DriveRow", () => {
  it("opens once from its name and from the row around it", () => {
    const { onOpen } = renderRow();
    fireEvent.click(screen.getByRole("button", { name: "Open Work" }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Open Work" }).parentElement as HTMLElement);
    expect(onOpen).toHaveBeenCalledTimes(2);
  });

  it("does not open from its own controls or from an item in its menu", async () => {
    const { onOpen, onPause } = renderRow();
    fireEvent.click(screen.getByRole("button", { name: "Leave folder" }));
    const trigger = screen.getByRole("button", { name: "Actions for Work" });
    fireEvent.click(trigger);
    fireEvent.keyDown(trigger, { key: "Enter" });
    fireEvent.click(await screen.findByText("Pause syncing"));
    expect(onPause).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("is plain text where it cannot be opened", () => {
    renderRow({ onOpen: undefined });
    expect(screen.queryByRole("button", { name: "Open Work" })).toBeNull();
    expect(screen.getByText("Work")).toBeInTheDocument();
  });

  it("runs the facts together, and leaves an unknown one out with its dot", () => {
    const dots = (root: Element) => root.querySelectorAll("span[aria-hidden]").length;
    const { container, rerender } = render(
      <DriveRowFacts size={{ text: "2.4 GB" }} files={{ text: fileCountLabel(1290) }} date={{ text: "Apr 27" }} />,
    );
    expect(container).toHaveTextContent("2.4 GB1,290 filesApr 27");
    expect(dots(container)).toBe(2);
    rerender(<DriveRowFacts files={{ text: fileCountLabel(1) }} date={{ text: "Apr 27" }} />);
    expect(container).toHaveTextContent("1 fileApr 27");
    expect(dots(container)).toBe(1);
    rerender(<DriveRowFacts files={{ text: fileCountLabel(1290) }} />);
    expect(dots(container)).toBe(0);
    rerender(<DriveRowFacts />);
    expect(container).toBeEmptyDOMElement();
  });
});
