import type { ReactNode } from "react";

import { cn } from "@/app/lib/utils";

/**
 * A titled card: a 40px head with an icon and a mono label in the accent
 * blue, over a white body that rises into it with its own rounded top.
 */
export default function OverviewPanel({
  title,
  icon,
  children,
  className,
}: {
  title: string;
  /** An 18px icon. */
  icon: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      aria-label={title}
      className={cn(
        "flex min-w-0 flex-col overflow-hidden rounded-lg border border-drive-border bg-drive-row-unread shadow-bevel",
        className,
      )}
    >
      <h2 className="flex h-[39px] shrink-0 items-center gap-1 px-4 font-mono text-mono-label uppercase text-[#1f51be] dark:text-drive-accent-link">
        {icon}
        {title}
      </h2>
      <div className="flex min-h-0 flex-1 flex-col rounded-t-lg border-t border-drive-border bg-drive-surface">
        {children}
      </div>
    </section>
  );
}
