import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { readFileSync } from "node:fs";
import { join } from "node:path";

vi.mock("@tauri-apps/api/app", () => ({ getVersion: () => Promise.resolve("0.6.30") }));
vi.mock("@/components/dashboard-title-wrapper/ProfileCard", () => ({
  default: () => <div data-testid="profile" />,
}));

import SidebarFooter from "../SidebarFooter";

describe("the sidebar footer", () => {
  it("puts the version under the account", async () => {
    render(<SidebarFooter collapsed={false} />);
    const line = await screen.findByText("v0.6.30");
    expect(line).toHaveAttribute("title", "Version 0.6.30");
    expect(screen.getByTestId("profile").compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  // The rail has no room for the version; Settings, Updates has it.
  it("leaves the version off the rail", () => {
    render(<SidebarFooter collapsed />);
    expect(screen.queryByText(/0\.6\.30/)).not.toBeInTheDocument();
  });

  // One quiet line: the promise on the left, the version on its right.
  it("puts the version on the right of the end-to-end encrypted line", async () => {
    render(<SidebarFooter collapsed={false} />);
    const version = await screen.findByText("v0.6.30");
    const e2e = screen.getByText("End-to-end encrypted");
    const row = e2e.closest("div")!;
    expect(row).toContainElement(version);
    expect(row).toHaveTextContent("End-to-end encryptedv0.6.30");
    expect(e2e.compareDocumentPosition(version) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(row.className).toContain("justify-between");
    expect(row.className).toContain("text-drive-text-subtle");
    // The words never wrap; the number is what gives way.
    expect(e2e.className).toContain("whitespace-nowrap");
    expect(version.className).toContain("truncate");
  });

  // The rail has no room for the words: the lock stays, the words are
  // still read out and shown beside it on hover.
  it("keeps only the lock on the rail, still named", async () => {
    render(<SidebarFooter collapsed />);
    const e2e = screen.getByText("End-to-end encrypted");
    expect(e2e).toHaveClass("sr-only");
    expect(e2e.closest("p")?.querySelector("svg")).not.toBeNull();
    fireEvent.pointerMove(e2e.closest("p")!);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("End-to-end encrypted");
  });

  // The account menu keeps Check for updates, without the number beside it.
  it("leaves the number out of the account menu", () => {
    const menu = readFileSync(join(process.cwd(), "app/components/dashboard-title-wrapper/ProfileCard.tsx"), "utf8");
    expect(menu).toContain("Check for updates");
    expect(menu).not.toContain("<AppVersion");
  });
});
