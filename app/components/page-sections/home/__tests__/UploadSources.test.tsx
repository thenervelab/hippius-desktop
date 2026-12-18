import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

const query = vi.hoisted(() => ({
  data: undefined as unknown,
  isLoading: false,
  isError: false,
  error: null as unknown,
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
  Object.assign(query, { data: NONE, isLoading: false, isError: false, error: null, isFetching: false });
  query.refetch.mockReset();
});

const legend = () => screen.queryAllByRole("listitem").map((li) => li.textContent);

describe("UploadSources", () => {
  it("says how many files there are and each app's count, in the storage card's legend", () => {
    query.data = { ...NONE, desktop: 1247, desktop_bytes: 508.71e6, console: 111, mobile: 43629, other: 9076 };
    render(<UploadSources />);
    expect(screen.getByText("54,063")).toBeInTheDocument();
    expect(screen.getByText("files uploaded")).toBeInTheDocument();
    expect(legend()).toEqual(["Desktop1,247", "Web111", "Mobile43,629", "Other9,076"]);
  });

  it("leaves out an app nothing came from", () => {
    query.data = { ...NONE, mobile: 1, mobile_bytes: 2.4e9 };
    render(<UploadSources />);
    expect(screen.getByText("file uploaded")).toBeInTheDocument();
    expect(legend()).toEqual(["Mobile1"]);
  });

  it("shows a new account as nothing uploaded, without a legend", () => {
    render(<UploadSources />);
    expect(screen.getByText("0")).toBeInTheDocument();
    expect(legend()).toEqual([]);
  });

  it("holds its place while the first answer loads", () => {
    Object.assign(query, { data: undefined, isLoading: true });
    render(<UploadSources />);
    expect(screen.getAllByLabelText("Loading upload sources").length).toBeGreaterThan(0);
    expect(screen.queryByText("files uploaded")).toBeNull();
  });

  it("says it could not load, and tries again", () => {
    Object.assign(query, { data: undefined, isError: true, error: { kind: "Api", message: "502" } });
    render(<UploadSources />);
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load upload sources");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(query.refetch).toHaveBeenCalled();
  });
});
