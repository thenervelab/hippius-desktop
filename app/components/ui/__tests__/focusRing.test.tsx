// @vitest-environment jsdom
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Button } from "../button";
import { SegmentedControl } from "../SegmentedControl";

// Where Tab has gone must be visible: a focus ring of 40% blue measured
// about 1.8:1 against the page in light and 1.5:1 in dark, under the 3:1 a
// focus indicator needs. The shared controls draw the solid accent.

const UI_DIR = path.resolve(__dirname, "..");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return name === "__tests__" ? [] : sourceFiles(full);
    return /\.tsx?$/.test(name) ? [full] : [];
  });
}

describe("focus rings in the shared controls", () => {
  it("are never a see-through accent", () => {
    const faint = sourceFiles(UI_DIR).flatMap((file) =>
      [...readFileSync(file, "utf8").matchAll(/focus-visible:ring-drive-accent\/\d+/g)].map(
        (m) => `${path.relative(UI_DIR, file)}: ${m[0]}`,
      ),
    );
    expect(faint).toEqual([]);
  });

  it("leave a gap around a filled button, where a flush blue ring would vanish into the blue", () => {
    render(
      <>
        <Button variant="primary">Save</Button>
        <Button variant="secondary">Cancel</Button>
      </>,
    );
    const save = screen.getByRole("button", { name: "Save" });
    expect(save.className).toContain("focus-visible:ring-drive-accent");
    expect(save.className).toContain("focus-visible:ring-offset-2");
    // A transparent offset shows the ring underneath, so there is no gap.
    expect(save.className).toContain("focus-visible:ring-offset-drive-surface");
    expect(save.className).not.toContain("ring-offset-transparent");
    expect(screen.getByRole("button", { name: "Cancel" }).className).not.toContain("ring-offset-2");
  });

  it("are drawn on every size of segmented control, the default one included", () => {
    render(
      <SegmentedControl
        ariaLabel="Payments"
        tabs
        options={[
          { value: "history", label: "History" },
          { value: "invoices", label: "Invoices" },
        ]}
        value="history"
        onChange={() => undefined}
      />,
    );
    for (const tab of screen.getAllByRole("tab")) {
      expect(tab.className).toContain("focus-visible:ring-2");
      expect(tab.className).toContain("focus-visible:ring-drive-accent");
    }
  });
});
