"use client";

import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

import { useSelectionToolbarSlot } from "./SelectionToolbarSlot";

/**
 * The files card: a title and its controls on one 52px line, then the table
 * or cards on the surface below it. Drive, Captures, Shared Drives and
 * Overview's Recent Files all draw their files in it.
 *
 * While rows are picked, the selection's actions lie over that line. The
 * controls under them keep their box and only hide, so the line keeps its
 * height, wrapped or not, and the table never moves.
 */
export default function FilesPanel({
  title,
  lead,
  controls,
  chips,
  children,
  className,
}: {
  title: string;
  /**
   * What starts the line where the title is the page's own name, which the top
   * bar already shows (Starred, Trash): the title is then only read out.
   */
  lead?: ReactNode;
  /** Right-aligned on the title's line; wraps under it when there is no room. */
  controls?: ReactNode;
  /** The applied filters, on a line of their own under the controls. */
  chips?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  const selection = useSelectionToolbarSlot();
  return (
    <section
      className={cn(
        "flex w-full flex-col overflow-hidden rounded-lg border border-drive-border bg-drive-row-unread",
        className,
      )}
    >
      <div className="relative">
        <div
          className={cn(
            "flex min-h-[52px] min-w-0 flex-wrap items-center gap-x-3 gap-y-2 py-2.5 pl-5 pr-2.5",
            selection?.docked && "invisible",
          )}
        >
          <h2 className={lead === undefined ? "shrink-0 text-[18px] font-medium leading-8 text-drive-text" : "sr-only"}>
            {title}
          </h2>
          {lead}
          <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-2">
            {controls}
          </div>
        </div>
        {selection ? (
          <div
            ref={selection.setHost}
            data-testid="selection-toolbar-slot"
            className={cn("absolute inset-0 @container", !selection.docked && "hidden")}
          />
        ) : null}
      </div>
      {chips ? <div className="px-5 pb-2.5">{chips}</div> : null}
      <div className="w-full rounded-t-lg border-t border-drive-border bg-drive-surface">{children}</div>
    </section>
  );
}
