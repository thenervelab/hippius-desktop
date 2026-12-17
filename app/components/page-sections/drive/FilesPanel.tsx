"use client";

import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

import { useSelectionToolbarSlot } from "./SelectionToolbarSlot";
import { useFitToWindow } from "./useFitToWindow";

/**
 * The files card: a title and its controls on one 52px line, then the table
 * or cards on the surface below it. Drive, Captures, Shared Drives, Starred
 * and the Overview all draw their files in it.
 *
 * The card ends where the window does and its rows scroll inside it, so the
 * toolbar, the column headings and the pager stay on screen. A short list
 * makes a short card.
 *
 * While rows are picked, the selection's actions lie over that line. The
 * controls under them keep their box and only hide, so the line keeps its
 * height, wrapped or not, and the table never moves.
 */
export default function FilesPanel({
  title,
  lead,
  titleAction,
  controls,
  chips,
  footer,
  children,
  className,
}: {
  title: string;
  /**
   * What starts the line where the title is the page's own name, which the top
   * bar already shows (Starred, Trash): the title is then only read out.
   */
  lead?: ReactNode;
  /** Beside the title: the list's own search. */
  titleAction?: ReactNode;
  /** Right-aligned on the title's line; wraps under it when there is no room. */
  controls?: ReactNode;
  /** The applied filters, on a line of their own under the controls. */
  chips?: ReactNode;
  /** Under the rows and never scrolled away with them: the pager. */
  footer?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  const selection = useSelectionToolbarSlot();
  const { panelRef, bodyRef } = useFitToWindow();
  return (
    <section
      ref={panelRef}
      className={cn(
        "flex w-full flex-col overflow-hidden rounded-lg border border-drive-border bg-drive-row-unread",
        className,
      )}
    >
      <div className="relative shrink-0 @container">
        <div
          className={cn(
            "flex min-h-[51px] min-w-0 flex-wrap items-center gap-x-3 gap-y-2 pb-2.5 pt-[9px] pl-[19px] pr-[9px]",
            selection?.docked && "invisible",
          )}
        >
          <h2 className={lead === undefined ? "shrink-0 text-[18px] font-medium leading-8 text-drive-text" : "sr-only"}>
            {title}
          </h2>
          {lead}
          {titleAction}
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
      {chips ? <div className="shrink-0 px-5 pb-2.5">{chips}</div> : null}
      <div className="flex min-h-0 w-full flex-col overflow-hidden rounded-t-lg border-t border-drive-border bg-drive-surface">
        <div ref={bodyRef} className="files-scroll min-h-0 w-full">
          {children}
        </div>
        {footer ? <div className="shrink-0 border-t border-drive-border px-5 py-2.5">{footer}</div> : null}
      </div>
    </section>
  );
}
