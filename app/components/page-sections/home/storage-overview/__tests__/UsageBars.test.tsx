import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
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

  // A 10 TB plan with 180 GB in it: the kinds still fill the row, so a drive of
  // mostly images reads as mostly images, not as one bar of one colour.
  it("draws what the drive is made of across the whole row, however empty the plan", () => {
    show({
      buckets: [
        { key: "images", label: "Images", colorClass: "bg-drive-usage-images", count: 20906 },
        { key: "videos", label: "Videos", colorClass: "bg-drive-usage-videos", count: 4068 },
        { key: "docs", label: "Docs", colorClass: "bg-drive-usage-docs", count: 71 },
        { key: "others", label: "Others", colorClass: "bg-drive-usage-others", count: 29016 },
      ],
    });
    const bars = (name: RegExp) => screen.getByRole("button", { name }).children.length;
    expect(bars(/^images/) + bars(/^videos/) + bars(/^docs/) + bars(/^others/)).toBe(USAGE_BAR_COUNT);
    expect(bars(/^images/)).toBe(14);
    expect(bars(/^docs/)).toBe(1);
    expect(screen.getByRole("group", { name: "Files by type" }).querySelectorAll(".bg-drive-usage-free")).toHaveLength(0);
  });

  it("grows the bars in once, from the left, and not again", () => {
    vi.useFakeTimers();
    try {
      show();
      const all = () => [...screen.getByRole("group", { name: "Files by type" }).querySelectorAll("span")];
      const delays = all().map((bar) => bar.style.animationDelay);
      expect(delays[0]).toBe("0ms");
      expect(delays[delays.length - 1]).toBe(`${(USAGE_BAR_COUNT - 1) * 14}ms`);
      act(() => vi.advanceTimersByTime(2000));
      expect(all().every((bar) => bar.style.animationDelay === "")).toBe(true);
    } finally {
      vi.useRealTimers();
    }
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
