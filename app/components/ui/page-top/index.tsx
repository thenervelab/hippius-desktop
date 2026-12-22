import type { ReactNode } from "react";

import { cn } from "@/app/lib/utils";

interface PageTopProps {
  /** The page's name, for screen readers only: the top bar shows it. */
  title: string;
  /** The page's own buttons, at the right end of a row of their own. */
  actions?: ReactNode;
  className?: string;
}

/**
 * The start of a page's body. A page draws no title or subtitle there: its
 * name and its info icon are in the top bar (`DashboardTitleWrapper`), so
 * all that is left is the page's own buttons, or a gap when it has none.
 */
export default function PageTop({ title, actions, className }: PageTopProps) {
  return (
    <>
      <h1 className="sr-only">{title}</h1>
      {actions ? (
        <div className={cn("flex w-full shrink-0 flex-wrap items-center justify-end gap-2 px-3 py-3", className)}>
          {actions}
        </div>
      ) : (
        <div aria-hidden className={cn("h-3 w-full shrink-0", className)} />
      )}
    </>
  );
}
