import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * What a list on the Shared page says when it has no rows to show: nothing
 * there yet, or it could not load. An icon, a line, and the one thing to do,
 * centred in the list's own card.
 */
export default function SharedState({
  icon,
  tone = "default",
  title,
  titleId,
  description,
  children,
  footer,
  className,
}: {
  icon: ReactNode;
  tone?: "default" | "danger";
  title: string;
  /** `id` for the title, when a region is named by it. */
  titleId?: string;
  description: ReactNode;
  /** The button. */
  children?: ReactNode;
  /** A quiet link under it, such as the docs. */
  footer?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex w-full flex-col items-center px-6 py-14 text-center", className)}>
      <span
        aria-hidden
        className={cn(
          "mb-3 flex size-10 items-center justify-center rounded-full [&>svg]:size-5",
          tone === "danger" ? "bg-drive-danger-soft text-drive-danger" : "bg-drive-accent/10 text-drive-accent-link",
        )}
      >
        {icon}
      </span>
      <h3 id={titleId} className="text-body-02 text-drive-text">
        {title}
      </h3>
      <p className="mt-1 max-w-sm text-body-03 text-drive-text-muted">{description}</p>
      {children ? <div className="mt-4">{children}</div> : null}
      {footer ? <div className="mt-4 text-body-04">{footer}</div> : null}
    </div>
  );
}

/** The card a shared list is drawn in. */
export const SHARED_LIST_CARD = "overflow-hidden rounded-panel border border-drive-border bg-drive-surface shadow-bevel";
