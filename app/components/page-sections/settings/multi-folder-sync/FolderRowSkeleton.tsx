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
    <div className="flex items-start gap-[7px] pb-2.5 pl-[9px] pr-0.5 pt-[11px]">
      <Skeleton width={18} height={18} className="mt-px shrink-0 rounded" />
      <div className="min-w-0 flex-1">
        <div className="flex h-[21px] items-center gap-2">
          <Skeleton width={120} height={12} />
          {hasStatusBadge && <Skeleton width={62} height={19} className="rounded-full" />}
        </div>
        <div className="mt-2 flex h-3.5 items-center pl-[5px]">
          <Skeleton width={220} height={10} />
        </div>
        <div className="mt-2 flex h-[18px] items-center pl-[5px]">
          <Skeleton width={180} height={12} />
        </div>
      </div>
    </div>
  );
}
