import type { ReactNode } from "react";

/**
 * The dialog's buttons, right-aligned at the bottom. It sticks to the bottom
 * of the dialog's scrolling body, so Done stays in reach when the rules make
 * the dialog taller than the window.
 */
export default function DialogFooter({ children }: { children: ReactNode }) {
  return (
    <div className="sticky -bottom-[11px] z-10 -mx-[11px] -mb-[11px] mt-auto flex flex-wrap items-center justify-end gap-2.5 bg-drive-overlay px-[11px] pb-[11px] pt-1">
      {children}
    </div>
  );
}
