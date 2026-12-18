"use client";

import React from "react";

/**
 * The box a list of drives sits in: its name and what can be added to it on
 * one 39px line, then the rows on the surface below.
 */
export default function DriveListCard({
  label,
  icon,
  info,
  headerAction,
  children,
}: {
  label: string;
  icon?: React.ReactNode;
  /** An info button beside the name. */
  info?: React.ReactNode;
  /** Right-aligned on the name's line; wraps under it when there is no room. */
  headerAction?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-lg border border-drive-border bg-drive-row-unread">
      <div className="flex min-h-[39px] flex-wrap items-center gap-x-2 gap-y-1.5 py-1 pl-[9px] pr-2">
        {icon && <span className="inline-flex shrink-0 text-drive-accent-deep">{icon}</span>}
        <h2 className="truncate font-mono text-mono-label uppercase text-drive-accent-deep">
          {label}
        </h2>
        {info}
        {headerAction && (
          <div className="ml-auto flex flex-wrap items-center justify-end gap-3">
            {headerAction}
          </div>
        )}
      </div>
      <div className="overflow-hidden rounded-t-lg border-t border-drive-border bg-drive-surface">
        {children}
      </div>
    </section>
  );
}
