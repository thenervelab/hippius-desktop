"use client";

import React from "react";
import { cn } from "@/lib/utils";
import { SkeletonBlock } from "@/components/ui/SkeletonLoader";

interface CardViewSkeletonProps {
  isRecentFiles?: boolean;
  cards?: number;
}

/**
 * A single placeholder tile mirroring `FileCard`: the picture, the name
 * under it and the caption line. Used by the full-grid `CardViewSkeleton`
 * below AND rendered inline inside the real card grid while the next remote
 * page is on the wire, so the placeholders flow into the same grid cells the
 * incoming cards will occupy.
 */
export const FileCardSkeleton: React.FC = () => (
  <div className="flex w-full flex-col items-center gap-5 p-2">
    <SkeletonBlock className="h-[86px] w-[140px] max-w-full rounded-[8px]" />
    <div className="flex w-full flex-col items-center gap-1.5">
      <SkeletonBlock className="h-3.5 w-4/5 rounded-full" />
      <SkeletonBlock className="h-2.5 w-1/2 rounded-full" />
    </div>
  </div>
);

/**
 * Card-grid skeleton used while the FilesTable is rendered in card view
 * and the underlying data is still loading. Mirrors `card-view/index.tsx`:
 * same auto-fill grid, same tile shape — so the layout doesn't jump when real cards replace placeholders.
 */
const CardViewSkeleton: React.FC<CardViewSkeletonProps> = ({
  isRecentFiles = false,
  cards = 8,
}) => (
  <div className="flex flex-col gap-y-8 relative">
    <div
      className={cn(
        "w-full relative",
        isRecentFiles ? "min-h-[12.5rem]" : "min-h-[43.75rem]",
      )}
    >
      <div className="grid grid-cols-[repeat(auto-fill,minmax(224px,1fr))] gap-x-2 gap-y-6 p-4">
        {Array.from({ length: cards }).map((_, index) => (
          <FileCardSkeleton key={`card-skeleton-${index}`} />
        ))}
      </div>
    </div>
  </div>
);

export default CardViewSkeleton;
