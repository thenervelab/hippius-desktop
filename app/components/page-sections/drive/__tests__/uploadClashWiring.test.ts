import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const readCode = (rel: string) =>
  readFileSync(join(here, rel), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

// Every way into an upload asks before it writes over a name: the drive's
// upload dialogs (also what a drop on a synced drive opens), the in-folder
// dialogs, and the straight-to-server route a browsed drive and its drops
// use. An entry point that skips the question gets Rust's old refusal.
const entryPoints = [
  ["loose files into a synced drive", "../../../../lib/hooks/useFilesUpload/index.ts", "add_files"],
  ["files into a synced folder", "../upload-files-flow/index.tsx", "add_files"],
  ["a folder into a drive", "../FolderUploadDialog.tsx", "add_folder"],
  ["a folder into a synced folder", "../FolderToFolderUploadDialog.tsx", "add_folder"],
  ["files or a folder into a browsed drive", "../../../../lib/hooks/useRemoteUploadActions.ts", "uploadFilesToRemoteFolder"],
] as const;

describe("uploads ask about a name already used", () => {
  it.each(entryPoints)("%s", (_name, path, call) => {
    const code = readCode(path);
    const asked = code.indexOf("resolveUploadClashes(");
    expect(asked).toBeGreaterThan(-1);
    // The answers reach the upload call.
    expect(code).toContain("onClash");
    // And the question comes before the write.
    expect(code.indexOf(call, asked)).toBeGreaterThan(asked);
  });

  it("the one dialog is mounted for the whole app", () => {
    const layout = readCode("../../../../(pages)/layout.tsx");
    expect(layout).toContain("<UploadClashHost />");
  });
});
