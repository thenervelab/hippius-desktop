import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import React from "react";

import FilesNoEntriesFound from "../files-table/FilesNoEntriesFound";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

const overview = vi.hoisted(() => ({
  data: { source: "subscription" } as { source: string; overDisplay?: string | null },
}));
vi.mock("@/app/lib/hooks/api/useStorageOverview", () => ({
  useStorageOverview: () => overview,
}));

describe("FilesNoEntriesFound", () => {
  // Remote folders are read-only from the desktop: uploads into them are
  // not supported yet, so the empty state must not offer an upload CTA or
  // claim the storage is empty (only this folder is).
  it("renders a plain folder-empty notice with no upload CTA in remote views", () => {
    render(<FilesNoEntriesFound isRemoteView />);

    expect(screen.getByText("This folder is empty")).toBeInTheDocument();
    expect(screen.queryByText("Upload files")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Upload files to get started."),
    ).not.toBeInTheDocument();
  });

  it("keeps the upload CTA for local views", () => {
    render(<FilesNoEntriesFound />);

    expect(screen.getByText("This folder is empty")).toBeInTheDocument();
    expect(screen.getByText("Upload files")).toBeInTheDocument();
  });

  // Upload folder, as from the New menu, beside Upload files.
  it("offers Upload folder too when the folder takes one", () => {
    const onUploadFolder = vi.fn();
    render(<FilesNoEntriesFound onUploadFolder={onUploadFolder} />);
    expect(screen.getByRole("button", { name: "Upload files" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Upload folder" }));
    expect(onUploadFolder).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Upload files or a folder to get started.")).toBeInTheDocument();
  });

  it("offers no Upload folder before a sync folder is set up, or out of room", () => {
    const { rerender } = render(<FilesNoEntriesFound onUploadFolder={vi.fn()} isSyncPathConfigured={false} />);
    expect(screen.queryByRole("button", { name: "Upload folder" })).not.toBeInTheDocument();
    rerender(<FilesNoEntriesFound onUploadFolder={vi.fn()} isStorageFull />);
    expect(screen.queryByRole("button", { name: "Upload folder" })).not.toBeInTheDocument();
  });

  // A paid plan ended over the free storage: when the drive becomes
  // read-only, as the banners say it. A full paid plan keeps its own words.
  it("says when the drive becomes read-only when over the free storage", () => {
    overview.data = { source: "free", overDisplay: "2 GB over" };
    const { rerender } = render(<FilesNoEntriesFound isStorageFull />);
    expect(screen.getByText("You're over your free storage")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Uploads are paused. 14 days after your plan ends, your drive becomes read-only until you free up space or pick a plan. Your files are not deleted.",
      ),
    ).toBeInTheDocument();

    overview.data = { source: "subscription", overDisplay: null };
    rerender(<FilesNoEntriesFound isStorageFull />);
    expect(screen.getByText("You've used all the storage in your plan")).toBeInTheDocument();
  });
});
