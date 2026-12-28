"use client";

import type { ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";

import Sheet from "@/components/ui/Sheet";
import { cn } from "@/lib/utils";

interface SidePanelProps {
  side: "left" | "right";
  open: boolean;
  onClose: () => void;
  /** Accessible title for the sheet (visually hidden). */
  title: string;
  children: ReactNode;
}

/**
 * Slide-in sheet for small screens: the sidebar from the left, the details
 * or thread panel from the right. Radix Dialog gives focus trapping, Esc
 * and overlay dismissal; the content is whatever the desktop column shows.
 *
 * Mount it only below the breakpoint where the column is inline. Hiding it
 * with CSS is not enough: an open dialog still traps focus and hides the
 * page from assistive technology.
 */
export default function SidePanel({ side, open, onClose, title, children }: SidePanelProps) {
  const closeButton = (
    <Dialog.Close asChild>
      <button
        type="button"
        aria-label="Close"
        className="absolute right-2 top-2 z-10 inline-flex size-8 items-center justify-center rounded-md text-drive-text-muted hover:bg-drive-row-active hover:text-drive-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40"
      >
        <X className="size-4" aria-hidden />
      </button>
    </Dialog.Close>
  );

  // The right panel is the app's side sheet; the sheet only opens from the
  // right, so the navigation drawer keeps its own dialog in the same look.
  if (side === "right") {
    return (
      <Sheet
        open={open}
        onOpenChange={(next) => (!next ? onClose() : undefined)}
        title={title}
        layer="dialog"
        className="w-[min(360px,90vw)]"
      >
        {closeButton}
        <div className="flex min-h-0 flex-1 flex-col">{children}</div>
      </Sheet>
    );
  }

  return (
    <Dialog.Root open={open} onOpenChange={(next) => (!next ? onClose() : undefined)}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-backdrop animate-fade-in-0.2 bg-[var(--drive-sheet-backdrop)] backdrop-blur-[5.75px] dark:backdrop-blur-[11.5px]" />
        <Dialog.Content
          aria-describedby={undefined}
          className={cn(
            "fixed inset-y-0 left-0 z-dialog flex w-[min(360px,90vw)] flex-col border-r border-drive-sheet-border bg-drive-shell font-geist shadow-menu outline-none",
            "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left [animation-duration:200ms]",
          )}
        >
          <Dialog.Title className="sr-only">{title}</Dialog.Title>
          {closeButton}
          <div className="flex min-h-0 flex-1 flex-col">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
