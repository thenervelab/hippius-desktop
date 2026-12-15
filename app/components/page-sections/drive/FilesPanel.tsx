"use client";

import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * The files card: a title and its controls on one 52px line, then the table
 * or cards on the surface below it. Drive, Captures, Shared Drives and
 * Overview's Recent Files all draw their files in it.
 */
export default function FilesPanel({
  title,
  controls,
  chips,
  children,
  className,
}: {
  title: string;
  /** Right-aligned on the title's line; wraps under it when there is no room. */
  controls?: ReactNode;
  /** The applied filters, on a line of their own under the controls. */
  chips?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        "flex w-full flex-col overflow-hidden rounded-lg border border-drive-border bg-drive-row-unread",
        className,
      )}
    >
      <div className="flex min-h-[52px] min-w-0 flex-wrap items-center gap-x-3 gap-y-2 py-2.5 pl-5 pr-2.5">
        <h2 className="shrink-0 text-[18px] font-medium leading-8 text-drive-text">{title}</h2>
        <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-2">
          {controls}
        </div>
      </div>
      {chips ? <div className="px-5 pb-2.5">{chips}</div> : null}
      <div className="w-full rounded-t-lg border-t border-drive-border bg-drive-surface">{children}</div>
    </section>
  );
}
