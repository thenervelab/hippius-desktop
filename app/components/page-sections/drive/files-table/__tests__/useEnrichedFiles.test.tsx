import type { ReactNode } from "react";
import { createStore, Provider } from "jotai";
import { describe, expect, it } from "vitest";
import { renderHook } from "@testing-library/react";

import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { snapshotAtom } from "@/lib/hooks/useSyncSnapshot";
import { EMPTY_SNAPSHOT, type FileProgress } from "@/app/lib/types/syncSnapshot";
import { useEnrichedFiles } from "../useEnrichedFiles";

const row = (label: string, path: string, over: Partial<FormattedUserFile> = {}) =>
  ({ name: path.split("/").pop(), actualFileName: path, label, syncStatus: "synced", ...over }) as FormattedUserFile;

const moving = (label: string, path: string, over: Partial<FileProgress> = {}): FileProgress => ({
  label,
  path,
  fileName: path.split("/").pop() ?? path,
  action: "upload",
  status: "inProgress",
  progressPercent: 40,
  bytesEncrypted: 0,
  bytesTransferred: 40,
  totalBytes: 100,
  ...over,
});

/** The status of each row while `files` are moving. */
function statuses(rows: FormattedUserFile[], files: FileProgress[]) {
  const store = createStore();
  store.set(snapshotAtom, { ...EMPTY_SNAPSHOT, files });
  const wrapper = ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider>;
  const { result } = renderHook(() => useEnrichedFiles(rows), { wrapper });
  return result.current.map((file) => file.syncStatus);
}

describe("useEnrichedFiles", () => {
  it("marks the file that moves, and no file of the same name elsewhere", () => {
    const rows = [row("Work", "index.ts"), row("Work", "src/index.ts"), row("Home", "src/index.ts")];
    expect(statuses(rows, [moving("Work", "/src/index.ts")])).toEqual(["synced", "uploading", "synced"]);
  });

  it("tells a download from an upload", () => {
    const rows = [row("Work", "a.txt", { syncStatus: "pending" })];
    expect(statuses(rows, [moving("Work", "a.txt", { action: "download" })])).toEqual(["downloading"]);
  });

  it("shows a finished download as synced before Rust does, for that file only", () => {
    const rows = [
      row("Work", "a.txt", { syncStatus: "pending" }),
      row("Work", "b/a.txt", { syncStatus: "pending" }),
    ];
    const done = moving("Work", "a.txt", { action: "download", status: "completed" });
    expect(statuses(rows, [done])).toEqual(["synced", "pending"]);
  });

  it("leaves a folder of the same path alone", () => {
    expect(statuses([row("Work", "build", { isFolder: true })], [moving("Work", "build")])).toEqual(["synced"]);
  });
});
