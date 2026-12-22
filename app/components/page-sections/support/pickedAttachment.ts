import { stat } from "@tauri-apps/plugin-fs";
import {
  TICKET_ATTACHMENT_MAX_BYTES,
  TICKET_PHOTO_MAX_SOURCE_BYTES,
} from "@/app/lib/ticketAttachmentHint";

/** The types the support API takes, by extension. */
const ALLOWED = ["png", "jpg", "jpeg", "gif", "webp", "pdf", "txt", "log"];
/** Photos Rust makes smaller when they are over the limit. */
const PHOTOS = ["png", "jpg", "jpeg"];

export const WRONG_TYPE = "This file type can't be attached. Use an image, PDF or text file.";
export const TOO_LARGE = "This file is over 1 MB. Attach a smaller file.";
export const PHOTO_TOO_LARGE =
  "This picture can't be made smaller than 1 MB. Attach a smaller one.";

function extension(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

/**
 * Why a file called `name` of `size` bytes cannot be attached, or `null`
 * when it can. A photo may be larger than the limit: Rust makes it smaller
 * when it is sent. The same rules as Rust's (`ticket_attachment_size.rs`).
 */
export function attachmentRefusal(name: string, size: number): string | null {
  const ext = extension(name);
  if (!ALLOWED.includes(ext)) return WRONG_TYPE;
  if (PHOTOS.includes(ext)) {
    return size > TICKET_PHOTO_MAX_SOURCE_BYTES ? PHOTO_TOO_LARGE : null;
  }
  return size > TICKET_ATTACHMENT_MAX_BYTES ? TOO_LARGE : null;
}

/**
 * Check a picked file before it is listed, so a refusal shows at once and
 * not after Send. When its size cannot be read, it is listed: Rust checks
 * it again when it is sent.
 */
export async function pickedAttachmentRefusal(path: string, name: string): Promise<string | null> {
  const byType = attachmentRefusal(name, 0);
  if (byType) return byType;
  try {
    const info = await stat(path);
    return attachmentRefusal(name, info.size);
  } catch {
    return null;
  }
}
