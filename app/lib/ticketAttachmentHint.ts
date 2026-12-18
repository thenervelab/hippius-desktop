/**
 * What a support ticket's file picker takes. The sizes are Rust's
 * `MAX_ATTACHMENT_BYTES` and `MAX_PHOTO_SOURCE_BYTES`
 * (`src-tauri/src/utils/ticket_attachment_size.rs`), whose test fails if
 * these stop matching them: change both together.
 */

/** Largest file sent as a ticket attachment, in bytes. */
export const TICKET_ATTACHMENT_MAX_BYTES = 1_000_000;

/** Largest photo picked: a photo over the limit is made smaller when sent. */
export const TICKET_PHOTO_MAX_SOURCE_BYTES = 40 * 1024 * 1024;

/** The picker's types and limit, as people read them. */
export const TICKET_ATTACHMENT_HINT =
  "PNG, JPEG, GIF, WebP, PDF or text, up to 1 MB. Large photos are made smaller.";
