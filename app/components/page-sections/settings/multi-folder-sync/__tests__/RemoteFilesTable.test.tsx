import { useState } from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import RemoteFilesTable from "../remote-browser/RemoteFilesTable";
import type { TreeNode } from "../remote-browser/remoteTree";

const file = (name: string): TreeNode => ({
  name,
  path: name,
  isFolder: false,
  size_bytes: 10,
  timestamp: 0,
  typeLabel: "Document",
  children: [],
});
const ENTRIES = [file("a.txt"), file("b.txt")];
const NOTHING = () => {};

function Table() {
  const [selected, setSelected] = useState(new Set<string>());
  const toggle = (node: TreeNode) =>
    setSelected((prev) => new Set(prev.has(node.path) ? [...prev].filter((p) => p !== node.path) : [...prev, node.path]));
  return (
    <RemoteFilesTable
      entries={ENTRIES}
      selected={selected}
      sorting={[]}
      onSortingChange={NOTHING}
      onToggle={toggle}
      onEnterFolder={NOTHING}
    />
  );
}

describe("RemoteFilesTable", () => {
  it("keeps the keyboard on the checkbox that was ticked, and shows each tick", () => {
    render(<Table />);
    const box = screen.getByRole("checkbox", { name: "Select a.txt" });
    box.focus();
    fireEvent.click(box);
    expect(box.getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement).toBe(box);
    fireEvent.click(screen.getByRole("checkbox", { name: "Select b.txt" }));
    fireEvent.click(box);
    expect(box.getAttribute("aria-checked")).toBe("false");
    expect(screen.getByRole("checkbox", { name: "Select b.txt" }).getAttribute("aria-checked")).toBe("true");
  });
});
