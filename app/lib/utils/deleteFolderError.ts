import { errorMessage } from "@/lib/utils/errorUtils";

/**
 * Toast text for a failed folder delete, with Rust's reason. Read the listing
 * again as well: the server can finish a delete whose answer timed out here.
 */
export function deleteFolderErrorToast(error: unknown): string {
  return `Failed to delete folder: ${errorMessage(error)}`;
}
