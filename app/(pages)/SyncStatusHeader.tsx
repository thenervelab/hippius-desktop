import React from "react";
import { ChevronDown, ChevronUp } from "lucide-react";

import * as Icons from "@/components/ui/icons";
import { cn } from "@/lib/utils";

import SyncQueueOverallProgress from "./SyncQueueOverallProgress";
import type { StatusTone } from "./syncStatusText";

interface SyncStatusHeaderProps {
  canExpand: boolean;
  isExpanded: boolean;
  onToggle: () => void;
  onClose?: () => void;
  /** Overall percent, null while it is not known yet. */
  percentage: number | null;
  tone: StatusTone;
  tooltipContent: React.ReactNode;
  /** The bytes, or what the preparing scan has found. */
  detailsStart: React.ReactNode;
  /** The speed or the state's word. */
  detailsEnd: React.ReactNode;
}

/** The widget's always-visible part: title, overall progress, expand and close. */
const SyncStatusHeader: React.FC<SyncStatusHeaderProps> = ({
  canExpand,
  isExpanded,
  onToggle,
  onClose,
  percentage,
  tone,
  tooltipContent,
  detailsStart,
  detailsEnd,
}) => {
  return (
    <div className="flex items-start gap-[6px] p-[10px]">
      <div
        role={canExpand ? "button" : undefined}
        tabIndex={canExpand ? 0 : undefined}
        onClick={onToggle}
        onKeyDown={(event) => {
          if (!canExpand) return;
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onToggle();
          }
        }}
        data-testid="sync-status-toggle"
        className={cn(
          "min-w-0 flex-1 text-left outline-none",
          canExpand ? "cursor-pointer" : "cursor-default",
        )}
      >
        <div className="flex items-center gap-[6px]">
          <span className="flex-1 truncate text-[14px] font-medium leading-none tracking-[-0.4px] text-[#27272a] dark:text-white font-inter">
            Sync Queue
          </span>

          {canExpand &&
            (isExpanded ? (
              <ChevronDown className="size-4 stroke-[1.5px] shrink-0 text-[#71717B] dark:text-white" />
            ) : (
              <ChevronUp className="size-4 stroke-[1.5px] shrink-0 text-[#71717B] dark:text-white" />
            ))}
          {onClose && (
            <button
              type="button"
              aria-label="Close sync status"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                onClose();
              }}
              data-role="close-button"
              className="mt-[1px] inline-flex size-4 shrink-0 items-center justify-center rounded-full text-[#71717B] transition-colors hover:text-black dark:text-white dark:hover:text-white"
            >
              <Icons.Close className="size-3 pointer-events-none" />
            </button>
          )}
        </div>

        <div className="mt-1 flex items-center justify-between gap-[6px]">
          <SyncQueueOverallProgress
            percentage={percentage}
            label={percentage === null ? undefined : `${percentage}%`}
            tone={tone}
            indeterminate={percentage === null}
            tooltipContent={tooltipContent}
            detailsStart={detailsStart}
            detailsEnd={detailsEnd}
            detailsSize="sm"
            className="w-full"
          />
        </div>
      </div>
    </div>
  );
};

export default SyncStatusHeader;
