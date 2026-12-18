import { plainErrorMessage } from "@/app/lib/utils/errorUtils";

const STILL_CREATED =
  "Your ticket was created. You can attach the logs to a reply, or support will ask for them.";

/**
 * The description under "Application logs could not be attached". When the
 * server refused the file and said why (Rust reports it as
 * `kind: "Validation"`, its message the server's reason alone), the reason
 * comes first, such as "Unsupported file extension: .zip". Any other failure
 * keeps the plain sentence: a transport or server error is never shown.
 */
export function logsNotAttachedDescription(error: unknown): string {
  const kind =
    error && typeof error === "object"
      ? (error as { kind?: unknown }).kind
      : undefined;
  if (kind !== "Validation") return STILL_CREATED;
  const reason = plainErrorMessage(error, "");
  if (!reason) return STILL_CREATED;
  const sentence = /[.!?]$/.test(reason) ? reason : `${reason}.`;
  return `${sentence} ${STILL_CREATED}`;
}
