import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import {
  folderDisplayName,
  resolveUploadClashes,
  setUploadClashAsker,
  type UploadClash,
} from "@/app/lib/tauri/uploadClashes";
import type { ClashAnswers } from "@/app/lib/drive-move/runMove";

const local = { kind: "local", syncPath: "/Users/me/Hippius", subfolder: null } as const;

const clash = (path: string, extra: Partial<UploadClash> = {}): UploadClash => ({
  path,
  name: path.split("/").pop() ?? path,
  isFolder: false,
  takenByFolder: false,
  canReplace: true,
  ...extra,
});

describe("resolveUploadClashes", () => {
  const asker = vi.fn<(clashes: unknown[], name: string) => Promise<ClashAnswers | null>>();

  beforeEach(() => {
    invoke.mockReset();
    asker.mockReset();
    setUploadClashAsker(asker);
  });
  afterEach(() => setUploadClashAsker(null));

  it("uploads everything without asking when no name is taken", async () => {
    invoke.mockResolvedValue([]);
    const out = await resolveUploadClashes("5Me", local, ["/a/x.pdf", "/a/y.pdf"], "Work");
    expect(out).toEqual({ paths: ["/a/x.pdf", "/a/y.pdf"], onClash: {} });
    expect(asker).not.toHaveBeenCalled();
    expect(invoke).toHaveBeenCalledWith("find_upload_clashes", {
      accountId: "5Me",
      destination: local,
      paths: ["/a/x.pdf", "/a/y.pdf"],
    });
  });

  it("asks about the taken names and leaves the skipped ones out", async () => {
    invoke.mockResolvedValue([clash("/a/x.pdf"), clash("/a/y.pdf"), clash("/a/z.pdf")]);
    asker.mockResolvedValue(
      new Map([
        ["/a/x.pdf", "replace"],
        ["/a/y.pdf", "skip"],
        ["/a/z.pdf", "keepBoth"],
      ]),
    );
    const out = await resolveUploadClashes("5Me", local, ["/a/x.pdf", "/a/y.pdf", "/a/z.pdf", "/a/new.pdf"], "Work");
    expect(asker).toHaveBeenCalledWith(
      [
        expect.objectContaining({ item: { path: "/a/x.pdf", isFolder: false, name: "x.pdf" }, replaceable: true }),
        expect.anything(),
        expect.anything(),
      ],
      "Work",
    );
    expect(out).toEqual({
      paths: ["/a/x.pdf", "/a/z.pdf", "/a/new.pdf"],
      onClash: { "/a/x.pdf": "replace", "/a/z.pdf": "keepBoth" },
    });
  });

  it("never sends Replace where Rust said it does not fit", async () => {
    // A name that differs only in capitals: Replace would leave both.
    invoke.mockResolvedValue([clash("/a/Report.pdf", { canReplace: false })]);
    asker.mockResolvedValue(new Map([["/a/Report.pdf", "replace"]]));
    const out = await resolveUploadClashes("5Me", local, ["/a/Report.pdf"], "Work");
    expect(asker.mock.calls[0][0]).toEqual([expect.objectContaining({ replaceable: false })]);
    expect(out?.onClash).toEqual({ "/a/Report.pdf": "keepBoth" });
  });

  it("uploads nothing when the question is closed, or every item skipped", async () => {
    invoke.mockResolvedValue([clash("/a/x.pdf")]);
    asker.mockResolvedValue(null);
    expect(await resolveUploadClashes("5Me", local, ["/a/x.pdf", "/a/y.pdf"], "Work")).toBeNull();

    asker.mockResolvedValue(new Map([["/a/x.pdf", "skip"]]));
    expect(await resolveUploadClashes("5Me", local, ["/a/x.pdf"], "Work")).toBeNull();
  });

  it("skips a clash left unanswered when the dialog closed part way", async () => {
    invoke.mockResolvedValue([clash("/a/x.pdf"), clash("/a/y.pdf")]);
    asker.mockResolvedValue(new Map([["/a/x.pdf", "keepBoth"]]));
    const out = await resolveUploadClashes("5Me", local, ["/a/x.pdf", "/a/y.pdf"], "Work");
    expect(out).toEqual({ paths: ["/a/x.pdf"], onClash: { "/a/x.pdf": "keepBoth" } });
  });

  it("goes ahead as before when the check fails or nothing can ask", async () => {
    // Rust still refuses to write over a file nobody chose to replace.
    vi.spyOn(console, "warn").mockImplementation(() => {});
    invoke.mockRejectedValue({ kind: "Validation", message: "no" });
    expect(await resolveUploadClashes("5Me", local, ["/a/x.pdf"], "Work")).toEqual({
      paths: ["/a/x.pdf"],
      onClash: {},
    });

    setUploadClashAsker(null);
    invoke.mockReset();
    expect(await resolveUploadClashes("5Me", local, ["/a/x.pdf"], "Work")).toEqual({
      paths: ["/a/x.pdf"],
      onClash: {},
    });
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe("folderDisplayName", () => {
  it("names the last folder of the path, else the fallback", () => {
    expect(folderDisplayName("Work/Reports/", "Drive")).toBe("Reports");
    expect(folderDisplayName("Work\\Q1", "Drive")).toBe("Q1");
    expect(folderDisplayName(null, "Drive")).toBe("Drive");
    expect(folderDisplayName("", "Drive")).toBe("Drive");
  });
});
