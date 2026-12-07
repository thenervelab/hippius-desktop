import React, { type ReactNode } from "react";

import FramedDialog from "@/components/ui/FramedDialog";
import { cn } from "@/lib/utils";

/* A FramedDialog with a centred icon badge, an optional description under the
 * title, and an optional footer row. Defaults to the brand-blue border and
 * badge; pass `borderClassName` / `iconBgClassName` to recolour it (the
 * notification "Delete all" confirmation uses the destructive coral). */

interface DialogShellProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  icon: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  maxWidth?: string;
  contentClassName?: string;
  borderClassName?: string;
  iconBgClassName?: string;
  cardClassName?: string;
  /** Margin-top override on the title (gap between icon and title). */
  iconTitleGap?: string;
  /** Margin-top override on the description (gap between title and
   * description). Default `-mt-4` matches console's tight layout. */
  titleDescriptionGap?: string;
}

export const DialogShell: React.FC<DialogShellProps> = ({
  open,
  onClose,
  title,
  description,
  icon,
  children,
  footer,
  maxWidth = "max-w-[560px]",
  contentClassName,
  borderClassName = "bg-[#3167dd]",
  iconBgClassName = "bg-[#3167dd]",
  cardClassName = "bg-[#fbfbfb] dark:bg-[#1a1a1a]",
  iconTitleGap,
  titleDescriptionGap = "-mt-4",
}) => {
  return (
    <FramedDialog
      open={open}
      onClose={onClose}
      title={title}
      icon={icon}
      maxWidth={maxWidth}
      borderClassName={borderClassName}
      iconBgClassName={iconBgClassName}
      contentClassName={cn("px-4 py-3 sm:px-5 sm:py-4", contentClassName)}
      cardClassName={cardClassName}
      titleClassName={iconTitleGap}
    >
      {description ? (
        <p
          className={cn(
            "mb-3 text-center font-medium text-base leading-5 tracking-[-0.28px] text-[#7D7D7D] dark:text-grey-dark-600 sm:text-lg sm:leading-6 sm:tracking-[-0.3px]",
            titleDescriptionGap,
          )}
        >
          {description}
        </p>
      ) : null}
      {children}
      {footer ? <div className="mt-6">{footer}</div> : null}
    </FramedDialog>
  );
};
