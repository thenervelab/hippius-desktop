import type { ComponentProps, ReactNode } from "react";

import DriveListCard from "@/components/page-sections/drive/folder-list/DriveListCard";
import RefreshButton from "@/components/ui/refresh-button";
import { cn } from "@/lib/utils";

/**
 * The design's panel, the one My Drive lists its folders in: a 40px head with
 * an icon and a blue label, and a white body. Settings, Shared, Storage & Plan
 * and Help are all built from it. A screen reader hears it by its label.
 */
export default function Panel({
  label,
  icon,
  info,
  action,
  children,
  stretch = false,
  className,
}: {
  label: string;
  /** Drawn before the label, 18px with the design's 1.5px line. */
  icon: ReactNode;
  /** An info button beside the label. */
  info?: ReactNode;
  /** At the right of the head: the panel's own buttons, 30px. */
  action?: ReactNode;
  children: ReactNode;
  /** As tall as the panel beside it, the white body taking the rest. */
  stretch?: boolean;
  className?: string;
}) {
  return (
    <section aria-label={label} className={cn(
        "w-full min-w-0",
        stretch &&
          "flex [&>section>div:last-child]:flex-1 [&>section]:flex [&>section]:min-w-0 [&>section]:flex-1 [&>section]:flex-col",
        className,
      )}>
      <DriveListCard
        label={label}
        icon={
          <span aria-hidden className="inline-flex [&_svg]:size-[18px] [&_svg]:[stroke-width:2]">
            {icon}
          </span>
        }
        info={info}
        headerAction={action}
      >
        {children}
      </DriveListCard>
    </section>
  );
}

/** The one figure a panel is about: a balance, the next charge. The design's title size. */
export const PANEL_FIGURE_CLASS = "text-title tabular-nums text-drive-text";

/** Reads a panel's list again: a quiet icon in its head that turns while it does. */
export function PanelRefresh(props: Pick<ComponentProps<typeof RefreshButton>, "onClick" | "refetching" | "ariaLabel">) {
  return (
    <RefreshButton
      {...props}
      className="size-7 rounded-md border-transparent bg-transparent hover:bg-drive-row-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40 dark:border-transparent dark:bg-transparent dark:hover:bg-drive-row-active"
      iconClassName="size-4 opacity-70"
    />
  );
}
