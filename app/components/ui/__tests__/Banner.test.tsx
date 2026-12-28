import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import Banner from "../Banner";

afterEach(cleanup);

describe("Banner", () => {
  it("has a close button only when it can be put away, and calls it what it does", () => {
    const onDismiss = vi.fn();
    const { rerender } = render(<Banner tone="warning" title="Offline" />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    rerender(<Banner tone="warning" title="Offline" onDismiss={onDismiss} dismissLabel="Dismiss and go on syncing" />);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss and go on syncing" }));
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it("passes its role, name and ref on, so a caller can find and focus it", () => {
    const ref = { current: null as HTMLElement | null };
    render(<Banner ref={ref} tone="danger" role="region" title="Files are held" titleId="t" aria-labelledby="t" data-x="" />);
    const region = screen.getByRole("region", { name: "Files are held" });
    expect(ref.current).toBe(region);
    expect(region).toHaveAttribute("data-x");
  });
});
