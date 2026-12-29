import { invoke } from "@tauri-apps/api/core";
import type { Clash, ClashAnswers } from "@/app/lib/drive-move/runMove";

/**
 * Asking before an upload writes over a name that is already used.
 *
 * Rust decides what clashes (`find_upload_clashes`: names compared as Drive
 * on the web compares them) and applies the answers (Keep both numbering,
 * Replace as the next revision of the file there, Skip). This module only
 * carries the question to the one dialog `UploadClashHost` mounts, and the
 * answers back to the upload IPCs as `onClash`.
 */

/** Where an upload is going, in the shape `find_upload_clashes` takes. */
export type UploadDestination =
  | { kind: "local"; syncPath: string; subfolder?: string | null }
  | {
      kind: "remote";
      label: string;
      parentPath?: string | null;
      ownerSs58?: string | null;
      folderHash?: string | null;
    };

/** One picked item whose name is taken, mirroring Rust's `UploadClash`. */
export interface UploadClash {
  path: string;
  name: string;
  isFolder: boolean;
  takenByFolder: boolean;
  canReplace: boolean;
}

export type UploadClashChoice = "keepBoth" | "replace" | "skip";

/** The answers, keyed by picked path, as the upload IPCs take them. */
export type UploadClashChoices = Record<string, UploadClashChoice>;

export function findUploadClashes(
  accountId: string,
  destination: UploadDestination,
  paths: string[],
): Promise<UploadClash[]> {
  return invoke<UploadClash[]>("find_upload_clashes", { accountId, destination, paths });
}

type Asker = (clashes: Clash[], destinationName: string) => Promise<ClashAnswers | null>;

let asker: Asker | null = null;

/** Called by `UploadClashHost` on mount (and with null on unmount). */
export function setUploadClashAsker(next: Asker | null): void {
  asker = next;
}

/** What to upload once the clashes are answered. */
export interface ResolvedUpload {
  /** The picked paths still to upload: skipped ones are left out. */
  paths: string[];
  /** One answer per clashing path that is still uploaded. */
  onClash: UploadClashChoices;
}

/**
 * Ask about every picked item whose name is taken at `destination`, then
 * say what to upload and how. `null` means upload nothing: the dialog was
 * closed before any answer, or every item was skipped.
 *
 * A failed check never blocks the upload: it goes ahead as it did before
 * this question existed, and Rust still refuses to write over a file
 * nobody chose to replace.
 */
export async function resolveUploadClashes(
  accountId: string | null | undefined,
  destination: UploadDestination,
  paths: string[],
  destinationName: string,
): Promise<ResolvedUpload | null> {
  if (paths.length === 0) return null;
  if (!accountId || !asker) return { paths, onClash: {} };

  let clashes: UploadClash[];
  try {
    clashes = await findUploadClashes(accountId, destination, paths);
  } catch (err) {
    console.warn("[upload] could not check for names already used:", err);
    return { paths, onClash: {} };
  }
  if (clashes.length === 0) return { paths, onClash: {} };

  const answers = await asker(
    clashes.map((clash) => ({
      item: { path: clash.path, isFolder: clash.isFolder, name: clash.name },
      takenByFolder: clash.takenByFolder,
      replaceable: clash.canReplace,
    })),
    destinationName,
  );
  if (!answers) return null;

  const onClash: UploadClashChoices = {};
  const skipped = new Set<string>();
  for (const clash of clashes) {
    // Unanswered (the dialog closed part way) is a skip, as for a move.
    const answer = answers.get(clash.path) ?? "skip";
    if (answer === "skip") skipped.add(clash.path);
    else onClash[clash.path] = answer === "replace" && !clash.canReplace ? "keepBoth" : answer;
  }
  const kept = paths.filter((path) => !skipped.has(path));
  return kept.length > 0 ? { paths: kept, onClash } : null;
}

/** The last part of a folder path, for "is already in …". */
export function folderDisplayName(path: string | null | undefined, fallback: string): string {
  return (path ?? "").split(/[\\/]/).filter(Boolean).pop() ?? fallback;
}
