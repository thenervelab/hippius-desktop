import React from "react";

import { cn } from "@/app/lib/utils";

interface DetailCardProps {
  label: React.ReactNode;
  children: React.ReactNode;
  /** The value in the title colour (the file's name) rather than muted. */
  strong?: boolean;
}

/**
 * One fact of the details dialog: a small bordered card with its label on
 * top and the value under it. Not clipped, so the Arion Hash explanation
 * can open over the value.
 */
export const DetailCard: React.FC<DetailCardProps> = ({
  label,
  children,
  strong = false,
}) => (
  <section className="relative rounded-panel border border-drive-border bg-drive-surface shadow-bevel">
    <div className="flex items-center gap-1.5 rounded-t-[11px] border-b border-drive-border px-2 py-[7px] text-body-04 text-drive-text shadow-inset-bevel">
      {label}
    </div>
    <div
      className={cn(
        "min-w-0 break-words rounded-b-[11px] px-2 py-[7px] text-body-03 shadow-inset-bevel",
        strong ? "text-drive-text" : "text-drive-text-muted",
      )}
    >
      {children}
    </div>
  </section>
);

export default DetailCard;
