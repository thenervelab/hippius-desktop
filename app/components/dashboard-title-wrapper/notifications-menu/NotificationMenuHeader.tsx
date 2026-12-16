"use client";

import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select/Select";

interface CategoryOption {
  value: string;
  label: string;
}

interface NotificationMenuHeaderProps {
  count?: number;
  onClose?: () => void;
  activeCategory: string;
  onCategoryChange: (cat: string) => void;
  categoryOptions: CategoryOption[];
  /** Marks every notification read in place; the menu stays open. */
  onMarkAllRead?: () => void;
  /** Requests the delete-all flow. The confirmation dialog is owned by
   *  the menu root (outside the dropdown) so it survives the menu closing,
   *  and it asks before anything is deleted. */
  onClearAll?: () => void;
  /** Disables both bulk actions when there's nothing to act on. */
  bulkActionsDisabled?: boolean;
}

/** The head: the title, then the category filter and the two bulk actions. */
const NotificationMenuHeader: React.FC<NotificationMenuHeaderProps> = ({
  activeCategory,
  onCategoryChange,
  categoryOptions,
  onMarkAllRead,
  onClearAll,
  bulkActionsDisabled = false,
}) => {
  return (
    <div className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-drive-border px-3 shadow-bevel">
      <p className="m-0 text-body-02 text-drive-text">Notifications</p>

      <div className="flex min-w-0 items-center gap-1">
        {onMarkAllRead && (
          <Button
            type="button"
            variant="ghost"
            size="mini"
            onClick={onMarkAllRead}
            disabled={bulkActionsDisabled}
          >
            Mark all as read
          </Button>
        )}
        {onClearAll && (
          <Button
            type="button"
            variant="ghost"
            size="mini"
            onClick={onClearAll}
            disabled={bulkActionsDisabled}
          >
            Clear all
          </Button>
        )}
        <Select
          ariaLabel="Category"
          options={categoryOptions}
          value={activeCategory}
          onValueChange={onCategoryChange}
          size="compact"
          minimal
          className="w-auto"
          triggerClassName="h-8 rounded-[7px] px-2"
          contentClassName="min-w-[140px] z-[200]"
        />
      </div>
    </div>
  );
};

export default NotificationMenuHeader;
