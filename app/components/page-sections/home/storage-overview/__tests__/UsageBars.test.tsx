import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

import UsageBars, { USAGE_BAR_COUNT, type UsageBucket } from "../UsageBars";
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

  // The cards around the chart are `@container`s, which floating-ui takes for
  // the box a fixed element is placed in and the browser does not: drawn
  // inside the chart, the tooltip landed the card's offset from the window's
  // corner away from its bar (up over the top bar with the sidebar collapsed).
  it("draws a bar's tooltip outside the chart, so no card around it can move it", () => {
    render(
      <div data-testid="card" style={{ containerType: "inline-size", transform: "translateX(12px)" }}>
        <UsageBars buckets={BUCKETS} isLoading={false} isError={false} ariaLabel="Files by type" />
      </div>,
    );
    fireEvent.focus(screen.getByRole("button", { name: "videos: 1 file" }));
    const tooltip = screen.getByRole("tooltip");
    expect(tooltip).toHaveTextContent("Videos:1 file");
    expect(screen.getByTestId("card")).not.toContainElement(tooltip);
    const wrapper = tooltip.closest("[data-radix-popper-content-wrapper]");
    expect(wrapper?.parentElement).toBe(document.body);
  });

  it("says it could not load rather than drawing an empty drive", () => {
    show({ isError: true });
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.queryByRole("group")).toBeNull();
  });
});
