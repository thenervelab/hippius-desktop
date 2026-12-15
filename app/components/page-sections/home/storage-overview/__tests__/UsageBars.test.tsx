import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

import UsageBars, { USAGE_BAR_COUNT, type UsageBucket } from "../UsageBars";

const BUCKETS: UsageBucket[] = [
  { key: "images", label: "Images", colorClass: "bg-drive-usage-images", count: 900 },
  { key: "videos", label: "Videos", colorClass: "bg-drive-usage-videos", count: 1 },
  { key: "docs", label: "Docs", colorClass: "bg-drive-usage-docs", count: 0 },
];

const show = (over: Partial<React.ComponentProps<typeof UsageBars>> = {}) =>
  render(<UsageBars buckets={BUCKETS} isLoading={false} isError={false} ariaLabel="Files by type" {...over} />);

describe("UsageBars", () => {
  it("shares a fixed number of bars, leaving none of the kinds it has out", () => {
    show();
    const images = screen.getByRole("button", { name: "images: 900 files" });
    const videos = screen.getByRole("button", { name: "videos: 1 file" });
    expect(images.children.length + videos.children.length).toBe(USAGE_BAR_COUNT);
    expect(videos.children.length).toBeGreaterThan(0);
  });

  it("leaves an empty kind out of the bars and the legend", () => {
    show();
    expect(screen.queryByText("Docs")).toBeNull();
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Images900", "Videos1"]);
  });

  it("dims the others while one is pointed at", () => {
    show();
    const [images, videos] = screen.getAllByRole("listitem");
    fireEvent.mouseEnter(images);
    expect(videos).toHaveClass("opacity-40");
    expect(images).not.toHaveClass("opacity-40");
  });

  it("draws grey bars and no legend for an empty drive", () => {
    show({ buckets: BUCKETS.map((b) => ({ ...b, count: 0 })) });
    expect(screen.getByRole("group", { name: "Files by type" }).children).toHaveLength(USAGE_BAR_COUNT);
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("says it could not load rather than drawing an empty drive", () => {
    show({ isError: true });
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.queryByRole("group")).toBeNull();
  });
});
