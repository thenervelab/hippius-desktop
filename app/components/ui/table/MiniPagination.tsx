"use client";

import React from "react";
import { cn } from "@/lib/utils";
import { ChevronLeft, ChevronRight } from "lucide-react";

interface MiniPaginationControlProps {
  currentPage: number;
  totalPages: number;
  pageSize: number;
  totalCount: number;
  onPrev: () => void;
  onNext: () => void;
  className?: string;
}

export const MiniPaginationControl: React.FC<MiniPaginationControlProps> = ({
  currentPage,
  totalPages,
  pageSize,
  totalCount,
  onPrev,
  onNext,
  className,
}) => {
  const start = (currentPage - 1) * pageSize + 1;
  const end = Math.min(currentPage * pageSize, totalCount);

  return (
    <div
      className={cn(
        "inline-flex h-8 items-center gap-1.5 rounded-lg border border-drive-chip-border bg-drive-raised",
        "px-2 shadow-raised",
        className,
      )}
    >
      <button
        type="button"
        onClick={onPrev}
        disabled={currentPage <= 1}
        aria-label="Previous page"
        className={cn(
          "flex size-5 items-center justify-center rounded transition-colors",
          currentPage <= 1 ? "opacity-40" : "hover:bg-drive-row-active",
        )}
      >
        <ChevronLeft className="size-3.5 text-drive-text-muted" />
      </button>

      <span className="whitespace-nowrap font-geist text-[14px] font-medium uppercase tabular-nums tracking-[-0.28px] text-drive-text-muted">
        {totalCount > 0 ? `${start}-${end} (${totalCount})` : "0-0 (0)"}
      </span>

      <button
        type="button"
        onClick={onNext}
        disabled={currentPage >= totalPages}
        aria-label="Next page"
        className={cn(
          "flex size-5 items-center justify-center rounded transition-colors",
          currentPage >= totalPages
            ? "opacity-40"
            : "hover:bg-drive-row-active",
        )}
      >
        <ChevronRight className="size-3.5 text-drive-text-muted" />
      </button>
    </div>
  );
};
