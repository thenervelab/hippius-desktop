import { invoke } from "@tauri-apps/api/core";

/**
 * A file the user picked for a support ticket. `token` stands for the file
 * in `upload_ticket_attachment`; the webview never holds its path, so it can
 * never send a file the user did not choose.
 */
export interface PickedAttachment {
  token: string;
  name: string;
  size: number;
}

/**
 * Open the system file picker for a ticket attachment (Rust's
 * `pick_ticket_attachment`). `null` when the user cancels; rejects with
 * Rust's sentence when the file cannot be attached (a folder, a type the API
 * refuses, a file other than a photo over 1 MB). A photo over 1 MB is made
 * smaller by Rust when it is sent (`ticket_attachment_size.rs`, `MAX_ATTACHMENT_BYTES`).
 */
export function pickTicketAttachment(): Promise<PickedAttachment | null> {
  return invoke<PickedAttachment | null>("pick_ticket_attachment");
}
