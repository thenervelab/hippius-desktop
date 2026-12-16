import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  MENU_ITEM_CLASS,
  MENU_ITEM_DESTRUCTIVE_CLASS,
  MENU_SEPARATOR_CLASS,
  MENU_SURFACE_CLASS,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export interface FolderCardMenuItem {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  variant?: "default" | "destructive";
  /** Renders dimmed and inert; `tooltip` (native `title`) states why. */
  disabled?: boolean;
  tooltip?: string;
  /** A line above this item, to start a group. Ignored on the first. */
  separatorBefore?: boolean;
}

interface FolderCardContextMenuProps {
  x: number;
  y: number;
  onClose: () => void;
  items: FolderCardMenuItem[];
}

export default function FolderCardContextMenu({
  x,
  y,
  onClose,
  items,
}: FolderCardContextMenuProps) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);

    const handleClickOutside = () => onClose();
    document.addEventListener("click", handleClickOutside);

    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handleEscape);

    return () => {
      document.removeEventListener("click", handleClickOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [onClose]);

  if (!mounted || items.length === 0) return null;

  const menuStyle = {
    top: `${Math.min(y, window.innerHeight - items.length * 38 - 32)}px`,
    left: `${Math.min(x, window.innerWidth - 236)}px`,
  };

  return createPortal(
    <div
      className="fixed z-float"
      style={menuStyle}
      onClick={(e) => e.stopPropagation()}
    >
      <div role="menu" className={cn(MENU_SURFACE_CLASS, "flex flex-col gap-0.5")}>
        {items.map((item, i) => {
          const isDestructive = item.variant === "destructive";
          return (
            <React.Fragment key={i}>
              {item.separatorBefore && i > 0 && (
                <div role="separator" className={cn(MENU_SEPARATOR_CLASS, "-mx-1.5")} />
              )}
              <button
                type="button"
                role="menuitem"
                // Disabled items keep their colour, dimmed, and lose only the
                // interactive affordances. Deliberately no
                // `pointer-events-none`: it would stop the element from ever
                // being a hover target, making the `title` tooltip
                // unreachable (the FileContextMenu Rename-row pattern).
                className={cn(
                  MENU_ITEM_CLASS,
                  "w-full text-left",
                  isDestructive && MENU_ITEM_DESTRUCTIVE_CLASS,
                  item.disabled
                    ? "cursor-not-allowed opacity-50"
                    : isDestructive
                      ? "hover:bg-drive-danger-soft"
                      : "hover:bg-drive-method-hover",
                )}
                disabled={item.disabled}
                title={item.tooltip}
                onClick={() => {
                  if (item.disabled) return;
                  item.onClick();
                  onClose();
                }}
              >
                {item.icon}
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
              </button>
            </React.Fragment>
          );
        })}
      </div>
    </div>,
    document.body,
  );
}
