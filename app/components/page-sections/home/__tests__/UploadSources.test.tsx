import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

const query = vi.hoisted(() => ({
  data: undefined as unknown,
  isPending: false,
  isError: false,
  isFetching: false,
  refetch: vi.fn(),
}));
vi.mock("@/app/lib/hooks/api/useDriveSummaries", () => ({ useSourceSummary: () => query }));

import UploadSources from "../UploadSources";

const NONE = {
  desktop: 0, desktop_bytes: 0,
  console: 0, console_bytes: 0,
  mobile: 0, mobile_bytes: 0,
  other: 0, other_bytes: 0,
};

beforeEach(() => {
  Object.assign(query, { data: NONE, isPending: false, isError: false, isFetching: false });
  query.refetch.mockReset();
});

const tiles = () => screen.queryAllByRole("listitem");

describe("UploadSources", () => {
  it("shows each source with its size, its files and its part of the whole", () => {
    query.data = { ...NONE, desktop: 1234567, desktop_bytes: 999.99e9, console: 1, console_bytes: 1e6 };
    render(<UploadSources />);
    expect(tiles()).toHaveLength(2);
    expect(tiles()[0]).toHaveTextContent("Desktop100%999.99 GB1,234,567 files");
    expect(tiles()[1]).toHaveTextContent("Web<1%1 MB1 file");
  });

  it("leaves a size out where none is known, rather than 0 B", () => {
    query.data = { ...NONE, other: 5 };
    render(<UploadSources />);
    expect(tiles()[0]).toHaveTextContent("Others100%5 files");
    expect(tiles()[0]).not.toHaveTextContent("0 B");
  });

  it("says nothing is uploaded yet", () => {
    render(<UploadSources />);
    expect(screen.getByText("Nothing uploaded yet")).toBeInTheDocument();
  });

  it("holds its place while the first answer loads", () => {
    Object.assign(query, { data: undefined, isPending: true });
    render(<UploadSources />);
    expect(screen.getByLabelText("Loading upload sources")).toBeInTheDocument();
    expect(screen.queryByText("Nothing uploaded yet")).toBeNull();
  });

  it("says it could not load, and tries again", () => {
    Object.assign(query, { data: undefined, isError: true });
    render(<UploadSources />);
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load upload sources");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(query.refetch).toHaveBeenCalled();
  });
});
