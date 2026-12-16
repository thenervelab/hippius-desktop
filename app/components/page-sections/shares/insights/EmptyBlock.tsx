import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

import { CARD, MUTED, STRONG } from "./panelStyles";

/**
 * The panel's one empty block: an icon, a line and a sentence on a quiet
 * card. `compact` is the one-line form a tab uses inside a busier panel.
 */
export default function EmptyBlock({
  icon,
  title,
  body,
  action,
  compact = false,
}: {
  icon: ReactNode;
  title: string;
  body: string;
  action?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div className={cn("flex items-start gap-3", compact ? "px-3 py-2.5" : "p-3.5", CARD)}>
      <span
        aria-hidden
        className={cn(
          "flex shrink-0 items-center justify-center bg-primary-50/10 text-primary-50 dark:bg-primary-50/20 dark:text-primary-brand-dark",
          compact ? "size-7 rounded-[8px]" : "size-9 rounded-[10px]",
        )}
      >
        {icon}
      </span>
      <div className="min-w-0">
        <p className={cn("text-[13.5px] font-semibold leading-5", STRONG)}>{title}</p>
        <p className={cn("mt-0.5 text-xs leading-[1.45]", MUTED)}>{body}</p>
        {action}
      </div>
    </div>
  );
}
