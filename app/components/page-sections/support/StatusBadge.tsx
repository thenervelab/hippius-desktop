"use client";

import React from "react";

export type TicketStatus =
  | "open"
  | "pending"
  | "resolved"
  | "closed"
  // Legacy value — older tickets created before the Open/Pending split
  // can still arrive from the server; keep the type so callers compile.
  | "in_progress";

interface StatusBadgeProps {
  status: TicketStatus | string;
  /**
   * Render only the dot + label inline (no pill background). Used inside
   * the message-thread header strip where the chrome already supplies a
   * container.
   */
  textVersion?: boolean;
}

type Config = {
  /** The token class that colours the dot (`text-*`; the dot draws in currentColor). */
  dotClass: string;
  label: string;
};

/* Every status shares the same neutral pill chrome: the dot colour is the
 * only thing that varies, so the table stays calm with many tickets side by
 * side. */
const STATUS_CONFIG: Record<string, Config> = {
  // Open: new ticket awaiting the first staff response.
  open: { dotClass: "text-drive-accent", label: "Open" },
  // Pending: replied / waiting on someone, in flight. A calm neutral so it
  // does not fight the green "done" states.
  pending: { dotClass: "text-drive-text-subtle", label: "Pending" },
  // Legacy mid-conversation state, treated like Pending.
  in_progress: { dotClass: "text-drive-text-subtle", label: "In Progress" },
  // Resolved and Closed both read as "the ticket is done".
  resolved: { dotClass: "text-drive-success", label: "Resolved" },
  closed: { dotClass: "text-drive-success", label: "Closed" },
};

function Dot({ className }: { className: string }) {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 9.5 9.5"
      fill="none"
      className={`flex-shrink-0 ${className}`}
      aria-hidden
    >
      <circle cx="4.75" cy="4.75" r="4.75" fill="currentColor" fillOpacity="0.2" />
      <circle cx="4.75" cy="4.75" r="2.375" fill="currentColor" />
    </svg>
  );
}

export default function StatusBadge({
  status,
  textVersion = false,
}: StatusBadgeProps) {
  const key = String(status ?? "")
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  // Fallback for unknown server values: title-case whatever arrived and
  // colour the dot grey.
  const cfg: Config = STATUS_CONFIG[key] ?? {
    dotClass: "text-drive-text-subtle",
    label: status
      ? String(status).charAt(0).toUpperCase() +
        String(status).slice(1).toLowerCase()
      : "—",
  };

  // Inline variant: no pill background, so the badge can sit inside other
  // chrome (the first-message header strip).
  if (textVersion) {
    return (
      <span className="inline-flex items-center gap-1">
        <Dot className={cfg.dotClass} />
        <span className="text-[10px] font-semibold leading-none tracking-[-0.2px] text-drive-text">
          {cfg.label}
        </span>
      </span>
    );
  }

  return (
    <span className="inline-flex h-5 shrink-0 items-center gap-1 rounded-full bg-[#efefef] px-[7px] dark:bg-drive-raised">
      <Dot className={cfg.dotClass} />
      <span className="text-[10px] font-semibold leading-none tracking-[-0.2px] text-drive-text">
        {cfg.label}
      </span>
    </span>
  );
}
