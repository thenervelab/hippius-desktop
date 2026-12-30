"use client";

import * as Menubar from "@radix-ui/react-menubar";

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

/** A highlighted action looks hovered, as the menu moves focus without a ring. */
const ACTION_HIGHLIGHT = "data-[highlighted]:bg-drive-row-active";

/**
 * The head: the title, then the category filter and the two bulk actions.
 *
 * The two actions are menu items, so the arrow keys reach them like the rows
 * below (a menu takes no Tab). Mark all as read keeps the menu open.
 */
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
          <Menubar.Item
            asChild
            disabled={bulkActionsDisabled}
            onSelect={(event) => {
              event.preventDefault();
              onMarkAllRead();
            }}
          >
            <Button
              type="button"
              variant="ghost"
              size="mini"
              className={ACTION_HIGHLIGHT}
              disabled={bulkActionsDisabled}
            >
              Mark all as read
            </Button>
          </Menubar.Item>
        )}
        {onClearAll && (
          <Menubar.Item asChild disabled={bulkActionsDisabled} onSelect={onClearAll}>
            <Button
              type="button"
              variant="ghost"
              size="mini"
              className={ACTION_HIGHLIGHT}
              disabled={bulkActionsDisabled}
            >
              Clear all
            </Button>
          </Menubar.Item>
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
