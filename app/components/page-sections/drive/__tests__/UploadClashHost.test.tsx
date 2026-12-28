import React from "react";
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import UploadClashHost from "../UploadClashHost";
import { resolveUploadClashes } from "@/app/lib/tauri/uploadClashes";

const local = { kind: "local", syncPath: "/Users/me/Hippius", subfolder: null } as const;

describe("UploadClashHost", () => {
  it("asks every upload's question in one dialog and hands the answers back", async () => {
    invoke.mockResolvedValue([
      { path: "/a/report.pdf", name: "report.pdf", isFolder: false, takenByFolder: false, canReplace: true },
      { path: "/a/Photos", name: "Photos", isFolder: true, takenByFolder: true, canReplace: false },
    ]);
    render(<UploadClashHost />);

    let result: Awaited<ReturnType<typeof resolveUploadClashes>> | undefined;
    await act(async () => {
      void resolveUploadClashes("5Me", local, ["/a/report.pdf", "/a/Photos"], "Work").then((r) => {
        result = r;
      });
    });

    expect(await screen.findByText(/is already in/)).toHaveTextContent("report.pdf is already in Work");
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    // A folder is never replaced: Keep both or Skip.
    expect(screen.getByRole("dialog")).toHaveTextContent("Photos is already in Work");
    expect(screen.queryByRole("button", { name: "Replace" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Keep both" }));

    await waitFor(() =>
      expect(result).toEqual({
        paths: ["/a/report.pdf", "/a/Photos"],
        onClash: { "/a/report.pdf": "replace", "/a/Photos": "keepBoth" },
      }),
    );
  });

  it("stops asking once it is gone", async () => {
    invoke.mockReset();
    const { unmount } = render(<UploadClashHost />);
    unmount();
    // With no dialog to ask in, the upload goes ahead and Rust refuses
    // a file nobody chose to replace.
    expect(await resolveUploadClashes("5Me", local, ["/a/x.pdf"], "Work")).toEqual({
      paths: ["/a/x.pdf"],
      onClash: {},
    });
    expect(invoke).not.toHaveBeenCalled();
  });
});
