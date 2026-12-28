import { cn } from "@/lib/utils";
import React from "react";

/* Generic skeleton placeholder ported from hippius-web. The desktop's
 * other skeletons are table-row-specific (SkeletonTableRow,
 * FilesTableSkeleton, etc.) — this is the inline "block of pulse" used
 * by stat cards and similar free-form layouts. */

/**
 * The look every loading placeholder shares: a see-through grey that shows on
 * the page ground and on a card in both themes, pulsing unless the system
 * asks for less motion. For a one-off placeholder in a class list.
 */
export const SKELETON_CLASS =
  "animate-pulse bg-drive-skeleton motion-reduce:animate-none";

/**
 * A grey block where words or a control will be, sized by its classes
 * (`h-4 w-36`, `size-8 rounded-full`). Hidden from screen readers: the
 * region it sits in says it is busy.
 */
export function SkeletonBlock({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cn(SKELETON_CLASS, "rounded-md", className)} />
  );
}

type SkeletonProps = {
  /**
   * The shape of the skeleton
   * @default "rectangle"
   */
  variant?: "rectangle" | "circle" | "text";
  /**
   * Width of the skeleton
   * @default "100%"
   */
  width?: string | number;
  /**
   * Height of the skeleton
   * @default "1rem"
   */
  height?: string | number;
  /**
   * Whether to show an animation
   * @default true
   */
  animated?: boolean;
  /**
   * Additional CSS classes
   */
  className?: string;
  /**
   * For text skeletons, the number of lines
   * @default 1
   */
  lines?: number;
};

const Skeleton: React.FC<SkeletonProps> = ({
  variant = "rectangle",
  width = "100%",
  height = "1rem",
  animated = true,
  className,
  lines = 1,
}) => {
  const skeletonStyles = cn(
    "bg-drive-skeleton rounded",
    animated && "animate-pulse motion-reduce:animate-none",
    variant === "circle" && "rounded-full",
    variant === "text" && "rounded-md",
    className,
  );

  const variantStyles = {
    width: width,
    height: variant === "text" ? "1rem" : height,
  };

  if (variant === "text" && lines > 1) {
    return (
      <div aria-hidden className="flex flex-col gap-2">
        {Array(lines)
          .fill(0)
          .map((_, i) => (
            <div
              key={i}
              className={skeletonStyles}
              style={{
                ...variantStyles,
                width:
                  i === lines - 1 && typeof width === "string" ? "70%" : width,
              }}
            />
          ))}
      </div>
    );
  }

  return <div aria-hidden className={skeletonStyles} style={variantStyles} />;
};

export default Skeleton;
