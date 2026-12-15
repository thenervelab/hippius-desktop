import React from "react";
import { ChevronDown, X } from "lucide-react";

import IconButton from "@/components/ui/IconButton";
import { cn } from "@/lib/utils";

interface SyncStatusHeaderProps {
  title: string;
  /** The overall state, shown here while the files are hidden. */
  status: React.ReactNode;
  canExpand: boolean;
  isOpen: boolean;
  onToggle: () => void;
  onClose?: () => void;
}

/** The panel's 46px bar, which is all there is of it while collapsed. */
const SyncStatusHeader: React.FC<SyncStatusHeaderProps> = ({
  title,
  status,
  canExpand,
  isOpen,
  onToggle,
  onClose,
}) => {
  return (
    // The whole bar toggles for the pointer; the chevron is the same control
    // for the keyboard and screen readers.
    <div
      onClick={canExpand ? onToggle : undefined}
      className={cn(
        "flex shrink-0 items-center gap-4 px-4 py-3 shadow-inset-bevel",
        canExpand && "cursor-pointer",
        isOpen && "border-b border-drive-border",
      )}
    >
      <h2 className="min-w-0 flex-1 truncate text-body-02 text-drive-text">
        {title}
      </h2>

      <div className="flex shrink-0 items-center gap-3">
        {!isOpen && status}

        {canExpand && (
          <IconButton
            label={isOpen ? "Hide files" : "Show files"}
            size="xs"
            aria-expanded={isOpen}
            data-testid="sync-status-toggle"
            onClick={(event) => {
              event.stopPropagation();
              onToggle();
            }}
            className="-m-1 text-drive-text-stat [&>svg]:size-5"
          >
            <ChevronDown strokeWidth={1.5} className={cn(!isOpen && "rotate-180")} />
          </IconButton>
        )}

        {onClose && (
          <IconButton
            label="Close sync status"
            size="xs"
            data-role="close-button"
            onClick={(event) => {
              event.stopPropagation();
              onClose();
            }}
            className="-m-1 text-drive-text-stat [&>svg]:size-5"
          >
            <X strokeWidth={1.5} />
          </IconButton>
        )}
      </div>
    </div>
  );
};

export default SyncStatusHeader;
