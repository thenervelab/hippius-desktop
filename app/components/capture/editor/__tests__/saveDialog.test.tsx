import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

import { SaveDialog } from "../EditorDialogs";

describe("SaveDialog", () => {
  it("is described by the file name and raises no missing description warning", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(
      <SaveDialog
        open
        fileName="Screenshot.png"
        copyNote="A copy is saved."
        replaceNote="The original is replaced."
        busy={false}
        error={null}
        onCancel={() => undefined}
        onSave={() => undefined}
      />,
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAccessibleDescription("Screenshot.png");
    const messages = [...warn.mock.calls, ...error.mock.calls].map((c) => String(c[0]));
    expect(messages.some((m) => m.includes("Description"))).toBe(false);
    warn.mockRestore();
    error.mockRestore();
  });
});
