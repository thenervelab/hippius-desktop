import StatusPill from "@/components/ui/StatusPill";
import { cn } from "@/lib/utils";
import React from "react";

type StatusType =
  | "failed"
  | "error"
  | "declined"
  | "cancelled"
  | "canceled"
  | "expired"
  | "pending"
  | "processing"
  | "in_progress"
  | "success"
  | "successful"
  | "completed"
  | "paid"
  | "confirmed"
  | "refunded"
  | "reversed";

/** The dot a state draws: red when it stopped, amber on its way, green when it went through. */
const STATE_OF: Record<StatusType, "error" | "pending" | "synced" | null> = {
  failed: "error",
  error: "error",
  declined: "error",
  cancelled: "error",
  canceled: "error",
  expired: "error",
  pending: "pending",
  processing: "pending",
  in_progress: "pending",
  success: "synced",
  successful: "synced",
  completed: "synced",
  paid: "synced",
  confirmed: "synced",
  // A refund or a reversal is neither good nor bad: the plain pill.
  refunded: null,
  reversed: null,
};

/**
 * Every state this badge can draw, and the resolver for a raw API string.
 *
 * Exported because a caller keeping its OWN copy of the list is how a status
 * goes unrendered: the drive history held a narrower set that omitted
 * `completed`, `paid`, `confirmed`, `in_progress`, `refunded` and `reversed`,
 * so a successful charge resolved to null and its Status cell drew nothing.
 * Derive from here, or pass `fallback` so an unknown state still reads as
 * text rather than as an empty cell.
 */
export const STATUS_TYPES: ReadonlySet<string> = new Set([
  "failed",
  "error",
  "declined",
  "cancelled",
  "canceled",
  "expired",
  "pending",
  "processing",
  "in_progress",
  "success",
  "successful",
  "completed",
  "paid",
  "confirmed",
  "refunded",
  "reversed",
]);

export function toStatusType(raw: string | null | undefined): StatusType | null {
  if (!raw) return null;
  const key = raw.toLowerCase().replace(/[\s-]+/g, "_");
  return STATUS_TYPES.has(key) ? (key as StatusType) : null;
}

interface Props {
  type: StatusType | null;
  fallback?: string;
  className?: string;
}

const StatusTypeBadge: React.FC<Props> = ({ type, fallback, className }) => {
  const label = type
    ? type.charAt(0).toUpperCase() + type.slice(1).replace(/_/g, " ")
    : fallback || "";

  if (!label) return null;

  const state = type ? STATE_OF[type] : null;
  if (state) {
    return <StatusPill state={{ kind: state }} label={label} className={className} />;
  }

  // Refunded, reversed or a state with no dot: the plain pill, so an
  // unknown state still reads as text rather than as an empty cell.
  return (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center rounded-full bg-drive-muted px-[7px] text-[10px] font-semibold leading-none tracking-[-0.2px] text-drive-text-muted",
        className,
      )}
    >
      {/* A neutral dot, so every status reads the same way. */}
      <span aria-hidden className="mr-1.5 size-1.5 shrink-0 rounded-full bg-drive-text-muted" />
      {label}
    </span>
  );
};

export default StatusTypeBadge;
