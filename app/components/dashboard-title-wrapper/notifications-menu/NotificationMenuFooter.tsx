"use client";

import Link from "next/link";
import * as Menubar from "@radix-ui/react-menubar";

interface NotificationMenuFooterProps {
  onClose?: () => void;
}

const NotificationMenuFooter: React.FC<NotificationMenuFooterProps> = ({
  onClose,
}) => {
  // A menu item like the rows above it, so the arrow keys reach it.
  return (
    <Menubar.Item asChild>
      <Link
        href="/notifications"
        onClick={onClose}
        className="flex h-8 w-full shrink-0 items-center border-t border-drive-border bg-drive-canvas px-4 text-body-04 text-drive-text-muted shadow-inset-bevel outline-none transition-colors hover:bg-drive-row-active data-[highlighted]:bg-drive-row-active focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-drive-accent/40"
      >
        <span className="min-w-0 flex-1 truncate">View more</span>
        <span aria-hidden>{"\u2192"}</span>
      </Link>
    </Menubar.Item>
  );
};

export default NotificationMenuFooter;
