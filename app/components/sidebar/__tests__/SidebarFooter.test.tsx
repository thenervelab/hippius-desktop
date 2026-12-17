import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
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
    const line = await screen.findByText("0.6.30");
    expect(line.closest("p")).toHaveTextContent("Version 0.6.30");
    expect(screen.getByTestId("profile").compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("keeps only the number on the rail", async () => {
    render(<SidebarFooter collapsed />);
    const line = await screen.findByText("0.6.30");
    expect(line.closest("p")).toHaveTextContent(/^0\.6\.30$/);
  });

  // The account menu keeps Check for updates, without the number beside it.
  it("leaves the number out of the account menu", () => {
    const menu = readFileSync(join(process.cwd(), "app/components/dashboard-title-wrapper/ProfileCard.tsx"), "utf8");
    expect(menu).toContain("Check for updates");
    expect(menu).not.toContain("<AppVersion");
  });
});
