// Typed wrappers around the setup step that gives a new account its first
// drive: a Hippius Drive folder in the home folder.
//
// Rust (`src-tauri/src/sync/drive/first_folder.rs`) decides everything:
// whether the account is offered the folder (no drive here or online), which
// name is free, where a folder picked with Change puts it, and when the drive
// can be made (after the unlock password). This module only moves those
// answers across the boundary.

import { invoke } from "@tauri-apps/api/core";

/** Rust's `FirstFolderOffer`: the folder setup shows. */
export interface FirstFolderOffer {
  /** The absolute path, sent back as the choice. */
  path: string;
  /** How it reads: `~/Hippius Drive` on macOS and Linux, the full path on Windows. */
  display: string;
  /** The folder's name, which is also the drive's. */
  name: string;
}

/** Rust's `FirstFolderResult`, tagged by `kind`. */
export type FirstFolderResult =
  | { kind: "nothing" }
  | { kind: "added"; label: string; name: string }
  | { kind: "needsPassword" }
  | { kind: "storageFull" }
  | { kind: "later" };

/** The folder to offer, or null when this account is not offered one. */
export function getFirstFolderOffer(): Promise<FirstFolderOffer | null> {
  return invoke("first_folder_offer");
}

/** Where the folder goes for a folder picked with Change; refused with Rust's sentence. */
export function getFirstFolderLocation(folder: string): Promise<FirstFolderOffer> {
  return invoke("first_folder_location", { folder });
}

/** Keep `path` as the answer until the drive can be made, or forget it (null). */
export function chooseFirstFolder(path: string | null): Promise<void> {
  return invoke("first_folder_choose", { path });
}

/** Make the folder kept in setup and add it as a drive, when it can be. */
export function createFirstFolder(): Promise<FirstFolderResult> {
  return invoke("first_folder_create");
}
