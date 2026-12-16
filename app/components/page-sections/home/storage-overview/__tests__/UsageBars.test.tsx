import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

import UsageBars, { USAGE_BAR_COUNT, usedBarCount, type UsageBucket } from "../UsageBars";
import { barsThatFit } from "../useBarRow";

const BUCKETS: UsageBucket[] = [
  { key: "images", label: "Images", colorClass: "bg-drive-usage-images", count: 900 },
  { key: "videos", label: "Videos", colorClass: "bg-drive-usage-videos", count: 1 },
  { key: "docs", label: "Docs", colorClass: "bg-drive-usage-docs", count: 0 },
];

const show = (over: Partial<React.ComponentProps<typeof UsageBars>> = {}) =>
  render(<UsageBars buckets={BUCKETS} isLoading={false} isError={false} ariaLabel="Files by type" {...over} />);

describe("UsageBars", () => {
  it("shares the row between the kinds, leaving none of the kinds it has out", () => {
    show();
    const images = screen.getByRole("button", { name: "images: 900 files" });
    const videos = screen.getByRole("button", { name: "videos: 1 file" });
    expect(images.children.length + videos.children.length).toBe(USAGE_BAR_COUNT);
    expect(videos.children.length).toBeGreaterThan(0);
  });

  it("colours as much of the row as the plan is full, and leaves the rest grey", () => {
    show({ usedShare: 0.25 });
    const coloured = screen.getAllByRole("button").reduce((sum, kind) => sum + kind.children.length, 0);
    expect(coloured).toBe(USAGE_BAR_COUNT / 4);
    const row = screen.getByRole("group", { name: "Files by type" });
    expect(row.querySelectorAll(".bg-drive-usage-free")).toHaveLength(USAGE_BAR_COUNT - coloured);
  });

  it("keeps a legend for a kind too small to have a bar", () => {
    show({ usedShare: 0.001 });
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it.each([
    [0, 0],
    [0.001, 1],
    [0.5, 18],
    [1, 36],
    [1.4, 36],
  ])("a plan %s full colours %s of 36 bars", (share, bars) => {
    expect(usedBarCount(share, 36)).toBe(bars);
  });

  it("puts in as many bars as the row has room for", () => {
    expect(barsThatFit(468, 7, 6.5)).toBe(35);
    expect(barsThatFit(594, 7, 6.5)).toBe(44);
    expect(barsThatFit(3, 7, 6.5)).toBe(1);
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
