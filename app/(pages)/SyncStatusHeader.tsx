import React from "react";

import CustomTooltip2 from "@/components/ui/CustomTooltip2";
import { cn } from "@/lib/utils";

interface SyncStatusHeaderProps {
  title: string;
  /** The overall state, shown here while the files are hidden. */
  status: React.ReactNode;
  /** What pointing at the title says: the counts, bytes, speed and time left. */
  details: React.ReactNode;
  canExpand: boolean;
  isOpen: boolean;
  onToggle: () => void;
}

/** The panel's 46px bar, which is all there is of it while collapsed. */
const SyncStatusHeader: React.FC<SyncStatusHeaderProps> = ({
  title,
  status,
  details,
  canExpand,
  isOpen,
  onToggle,
}) => {
  return (
    // The whole bar toggles for the pointer; the chevron is the same control
    // for the keyboard and screen readers.
    <div
      onClick={canExpand ? onToggle : undefined}
      className={cn(
        "flex h-[45px] shrink-0 items-center gap-3 pl-[15px] pr-[14px] shadow-inset-bevel",
        canExpand && "cursor-pointer",
        isOpen && "h-[46px] border-b border-drive-border",
      )}
    >
      <CustomTooltip2 side="top" className="!flex min-w-0 flex-1 items-center justify-between gap-3" tooltipContent={details}>
        <h2 className="min-w-0 truncate text-body-02 text-drive-text">{title}</h2>
        {isOpen ? null : status}
      </CustomTooltip2>

      {canExpand && (
        <button
          type="button"
          aria-label={isOpen ? "Hide files" : "Show files"}
          aria-expanded={isOpen}
          data-testid="sync-status-toggle"
          onClick={(event) => {
            event.stopPropagation();
            onToggle();
          }}
          className="-m-0.5 flex size-6 shrink-0 items-center justify-center rounded-md text-drive-text-stat outline-none transition-colors hover:bg-drive-row-active hover:text-drive-text focus-visible:ring-2 focus-visible:ring-drive-accent"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 20 20"
            fill="none"
            className={cn("size-5", !isOpen && "rotate-180")}
          >
            <path
              d="M3.5 6.75L10 13.25L16.5 6.75"
              stroke="currentColor"
              strokeWidth="1.25"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      )}
    </div>
  );
};

export default SyncStatusHeader;
