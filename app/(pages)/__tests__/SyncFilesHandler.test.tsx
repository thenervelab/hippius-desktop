import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

const route = vi.hoisted(() => ({ pathname: "/files" }));
vi.mock("next/navigation", () => ({ usePathname: () => route.pathname }));
vi.mock("../SyncStatusHandler", () => ({ default: () => <div data-testid="sync" /> }));

import SyncFilesHandler from "../SyncFilesHandler";

describe("where the sync panel sits", () => {
  it.each([
    ["/files", "bottom-[13px]"],
    ["/", "bottom-[13px]"],
    // Chat's message box runs along the bottom, with Send at the right.
    ["/chat", "bottom-28"],
    ["/chat/room-1", "bottom-28"],
  ])("on %s it is at %s", (pathname, position) => {
    route.pathname = pathname;
    render(<SyncFilesHandler />);
    expect(screen.getByTestId("sync").parentElement).toHaveClass(position);
  });

  it("leaves the page under its empty band clickable", () => {
    route.pathname = "/files";
    const { container } = render(<SyncFilesHandler />);
    expect(container.firstElementChild).toHaveClass("pointer-events-none");
  });
});
