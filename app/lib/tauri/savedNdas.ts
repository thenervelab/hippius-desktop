// Typed wrappers around the saved NDA commands (`src-tauri/src/shares/saved_ndas.rs`):
// the owner's reusable NDA texts, kept sealed in the account so every device
// and the web console read one list. Rust seals, opens and changes the list;
// these types only describe what crosses IPC.

import { invoke } from "@tauri-apps/api/core";

/** One saved NDA. */
export interface SavedNda {
  id: string;
  title: string;
  text: string;
  /** RFC 3339, when it was last saved. */
  updatedAt: string;
}

/** The owner's saved NDAs. */
export interface SavedNdas {
  /** The server keeps saved NDAs. Without it nothing of them is drawn. */
  offered: boolean;
  /** The list was read and can be changed here (not while the Drive is locked). */
  open: boolean;
  /** Most recently saved first. */
  ndas: SavedNda[];
}

export interface SavedNdaSaved {
  saved: SavedNda;
  list: SavedNdas;
}

export function listSavedNdas(): Promise<SavedNdas> {
  return invoke<SavedNdas>("saved_ndas_list");
}

/**
 * Save a text: a new entry without `id`, or the entry `id` replaced. Without
 * a title, Rust names it by the text's first line.
 */
export function saveSavedNda(text: string, id: string | null, title: string | null): Promise<SavedNdaSaved> {
  return invoke<SavedNdaSaved>("saved_ndas_save", { id, title, text });
}

export function renameSavedNda(id: string, title: string): Promise<SavedNdas> {
  return invoke<SavedNdas>("saved_ndas_rename", { id, title });
}

/** Links that use its text keep their own copy. */
export function removeSavedNda(id: string): Promise<SavedNdas> {
  return invoke<SavedNdas>("saved_ndas_remove", { id });
}
