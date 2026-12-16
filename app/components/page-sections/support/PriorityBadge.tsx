"use client";

import React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

/* Priority as a coloured word with a dot: grey when it can wait, amber for
 * the usual, red when it is pressing. */
const badgeVariants = cva(
  "inline-flex w-fit items-center gap-1.5 whitespace-nowrap text-body-04 before:size-1.5 before:shrink-0 before:rounded-full before:bg-current before:content-['']",
  {
    variants: {
      type: {
        low: "text-drive-text-muted",
        medium: "text-drive-warning",
        normal: "text-drive-warning",
        high: "text-drive-danger",
        urgent: "font-semibold text-drive-danger",
      },
    },
  },
);

type PriorityType = NonNullable<VariantProps<typeof badgeVariants>["type"]>;

interface Props {
  priority: PriorityType | string | null | undefined;
  className?: string;
}

const VALID = new Set<PriorityType>([
  "low",
  "medium",
  "normal",
  "high",
  "urgent",
]);

const PriorityBadge: React.FC<Props> = ({ priority, className }) => {
  const normalized = String(priority ?? "")
    .toLowerCase()
    .trim();
  const variant = (
    VALID.has(normalized as PriorityType) ? (normalized as PriorityType) : null
  ) as PriorityType | null;

  const label = normalized
    ? normalized.charAt(0).toUpperCase() + normalized.slice(1)
    : "—";

  return (
    <div
      className={cn(
        badgeVariants({ type: variant }),
        !variant && "text-drive-text-muted",
        className,
      )}
    >
      <span>{label}</span>
    </div>
  );
};

export default PriorityBadge;
