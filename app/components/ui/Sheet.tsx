"use client";

/**
 * The side sheet: a panel along the right edge, full height, over a backdrop.
 * File details, Manage access, a shared folder's file details and Insights
 * all open in it.
 *
 * It is a modal Radix dialog: focus stays inside while it is open, Escape or
 * a click on the backdrop closes it, and focus goes back to whatever had it
 * before. Radix only hands focus back to a `Dialog.Trigger`, and a sheet is
 * opened from menus, rows and links instead, so the sheet keeps its own note. With `resize` its left edge is a separator the owner drags (or
 * moves with the arrow keys) to change the width.
 */

import * as Dialog from "@radix-ui/react-dialog";
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type Ref,
} from "react";

import { cn } from "@/lib/utils";

/** The page behind the sheet. */
const BACKDROPS = {
  /** Frosted: the Drive panels. Blur only in light, a dark tint in dark (the token). */
  frost:
    "animate-fade-in-0.2 bg-[var(--drive-sheet-backdrop)] backdrop-blur-[5.75px] dark:backdrop-blur-[11.5px]",
  /** A light dim: Insights. */
  dim: "bg-black/20 backdrop-blur-[2px] dark:bg-black/50",
} as const;

/** The backdrop and the sheet on the z-index scale (`--z-*` in globals.css). */
const LAYERS = {
  /** Above dialogs and menus. A dialog it raises needs `lowered` while open. */
  sheet: { backdrop: "z-sheet-backdrop", sheet: "z-sheet" },
  /** Under the dialog layer, while a dialog raised from the sheet is open. */
  lowered: { backdrop: "z-sheet-lowered-backdrop", sheet: "z-sheet-lowered" },
  /** On the dialog layer, so the menus and dialogs it opens land over it. */
  dialog: { backdrop: "z-backdrop", sheet: "z-dialog" },
} as const;

/** The sheet's surface, border, shadow and entrance. */
const SURFACES = {
  /** The Drive panels: the page grey, sliding in. */
  panel:
    "animate-panel-in border-l border-drive-sheet-border bg-drive-shell font-geist shadow-menu",
  /** A shared folder's file details: the panel with a softer shadow, sliding in and out. */
  share:
    "border-l border-drive-sheet-border bg-drive-shell shadow-lg [animation-duration:200ms] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right",
  /** Insights: white, with the dialog shadow. */
  insights:
    "border-l border-drive-insights-border bg-drive-insights-surface font-geist text-drive-text shadow-dialog",
} as const;

export interface SheetResize {
  /** The width the owner chose, in pixels. */
  width: number;
  min: number;
  max: number;
  /** A new width; `commit` once the drag or the key press is done. */
  // eslint-disable-next-line no-unused-vars -- callback parameter documents the contract.
  onWidthChange: (width: number, commit?: boolean) => void;
  /** A double click: back to the usual width. */
  onReset: () => void;
  label: string;
  testId?: string;
}

export interface SheetProps {
  open: boolean;
  // eslint-disable-next-line no-unused-vars -- callback parameter documents the contract.
  onOpenChange: (open: boolean) => void;
  /**
   * The sheet's name for assistive tech; not drawn. Leave it out when the
   * content draws its own `Dialog.Title`.
   */
  title?: ReactNode;
  /** An accessible name that wins over the title. */
  ariaLabel?: string;
  backdrop?: keyof typeof BACKDROPS;
  layer?: keyof typeof LAYERS;
  surface?: keyof typeof SURFACES;
  /** The width, and anything else the sheet adds to the frame. */
  className?: string;
  style?: CSSProperties;
  testId?: string;
  contentRef?: Ref<HTMLDivElement>;
  resize?: SheetResize;
  children: ReactNode;
}

export default function Sheet({
  open,
  onOpenChange,
  title,
  ariaLabel,
  backdrop = "frost",
  layer = "sheet",
  surface = "panel",
  className,
  style,
  testId,
  contentRef,
  resize,
  children,
}: SheetProps) {
  const returnFocusTo = useRef<HTMLElement | null>(null);
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className={cn("fixed inset-0", LAYERS[layer].backdrop, BACKDROPS[backdrop])} />
        <Dialog.Content
          ref={contentRef}
          aria-label={ariaLabel}
          aria-describedby={undefined}
          data-testid={testId}
          style={style}
          // Fires before focus moves in: note who had it.
          onOpenAutoFocus={() => {
            const active = document.activeElement;
            returnFocusTo.current = active instanceof HTMLElement && active !== document.body ? active : null;
          }}
          onCloseAutoFocus={(event) => {
            const target = returnFocusTo.current;
            if (target && target.isConnected) {
              event.preventDefault();
              target.focus();
            }
          }}
          className={cn(
            "fixed inset-y-0 right-0 flex flex-col outline-none",
            LAYERS[layer].sheet,
            SURFACES[surface],
            className,
          )}
        >
          {title ? <Dialog.Title className="sr-only">{title}</Dialog.Title> : null}
          {resize ? <ResizeEdge {...resize} /> : null}
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const STEP = 16;
const BIG_STEP = 64;

/**
 * The left edge as a separator, from `sm` up: drag it left to widen the
 * sheet, use the arrow keys once it has focus (Shift for bigger steps, Home
 * and End for the ends), or double click it for the usual width.
 */
function ResizeEdge({ width, min, max, onWidthChange, onReset, label, testId }: SheetResize) {
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ x: number; width: number } | null>(null);

  // No text gets selected and the cursor stays put while dragging.
  useEffect(() => {
    if (!dragging) return;
    const body = document.body.style;
    const before = { cursor: body.cursor, userSelect: body.userSelect };
    body.cursor = "col-resize";
    body.userSelect = "none";
    return () => {
      body.cursor = before.cursor;
      body.userSelect = before.userSelect;
    };
  }, [dragging]);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, width };
    setDragging(true);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    // The sheet sits on the right: moving the edge left widens it.
    onWidthChange(drag.current.width + (drag.current.x - e.clientX));
  };
  const endDrag = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    onWidthChange(drag.current.width + (drag.current.x - e.clientX), true);
    drag.current = null;
    setDragging(false);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? BIG_STEP : STEP;
    let next: number | null = null;
    if (e.key === "ArrowLeft") next = width + step;
    else if (e.key === "ArrowRight") next = width - step;
    else if (e.key === "Home") next = min;
    else if (e.key === "End") next = max;
    if (next === null) return;
    e.preventDefault();
    onWidthChange(next, true);
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={width}
      tabIndex={0}
      title="Drag to resize. Double click to reset."
      data-testid={testId}
      data-dragging={dragging ? "true" : undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onKeyDown={onKeyDown}
      onDoubleClick={onReset}
      className="group absolute inset-y-0 -left-1.5 z-20 hidden w-3 cursor-col-resize touch-none outline-none sm:block"
    >
      <span
        aria-hidden
        className={cn(
          "absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-transparent transition-colors",
          "group-hover:bg-drive-resize-handle/40 group-focus-visible:bg-drive-resize-handle",
          dragging && "bg-drive-resize-handle",
        )}
      />
      <span
        aria-hidden
        className={cn(
          "absolute left-1/2 top-1/2 h-9 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-drive-resize-grip-border bg-drive-resize-grip opacity-0 shadow-sm transition-opacity",
          "group-hover:opacity-100 group-focus-visible:opacity-100",
          dragging && "opacity-100",
        )}
      />
    </div>
  );
}
