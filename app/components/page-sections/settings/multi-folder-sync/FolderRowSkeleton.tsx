"use client";

import { Skeleton } from "@/components/ui";

interface FolderRowSkeletonProps {
  /** A pill beside the name, as a drive on this computer has (Syncing, Paused). */
  hasStatusBadge?: boolean;
}

/**
 * Skeleton placeholder shaped like `DriveRow`: the name, its facts, then the
 * line under them, at the heights the real row has.
 */
export default function FolderRowSkeleton({
  hasStatusBadge = false,
}: FolderRowSkeletonProps) {
  return (
    <div className="flex items-start gap-2 py-3 pl-2.5 pr-2">
      <Skeleton width={18} height={18} className="shrink-0 rounded" />
      <div className="min-w-0 flex-1">
        <div className="flex h-5 items-center gap-2">
          <Skeleton width={120} height={14} />
          {hasStatusBadge && <Skeleton width={62} height={20} className="rounded-full" />}
        </div>
        <div className="mt-1 flex h-[18px] items-center gap-3">
          <Skeleton width={84} height={12} />
          <Skeleton width={96} height={12} />
          <Skeleton width={140} height={12} />
        </div>
        <div className="mt-1 flex h-5 items-center">
          <Skeleton width={220} height={14} />
        </div>
      </div>
      <Skeleton width={32} height={32} className="shrink-0 rounded-lg" />
    </div>
  );
}
