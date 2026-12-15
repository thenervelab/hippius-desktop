import React from "react";
import { cn } from "@/lib/utils";

export interface TrProps extends React.HTMLAttributes<HTMLTableRowElement> {
  rowHover?: boolean;
  transparent?: boolean;
  roundedHeader?: boolean;
  /** A plain prop under React 19; a drag-and-drop row registers its node. */
  ref?: React.Ref<HTMLTableRowElement>;
}

export const TABLE_ROW_ACTIVE_CLASSNAME = "bg-drive-row-active";
export const TABLE_ROW_HOVER_CLASSNAME =
  "group/hoverable-row cursor-pointer hover:bg-drive-row-active";

/**
 * A selected row: a quiet tint of the accent and nothing else, no border.
 * It has to read stronger than the hover fill above, or hovering an
 * unselected row looks more chosen than a selected one.
 */
export const TABLE_ROW_SELECTED_CLASSNAME =
  "bg-drive-accent/10 hover:bg-drive-accent/[0.14]";

/**
 * The keyboard focus box around a whole row. An outline, not a border or a
 * ring: a row in a collapsed-border table has no box of its own for those.
 */
export const TABLE_ROW_FOCUSED_CLASSNAME =
  "[outline:2px_solid_var(--drive-accent)] [outline-offset:-2px]";

export const Tr: React.FC<TrProps> = ({
  children,
  className,
  rowHover,
  transparent,
  roundedHeader,
  ...rest
}) => (
  <tr
    className={cn(
      rowHover && TABLE_ROW_HOVER_CLASSNAME,
      transparent && "*:bg-transparent",
      roundedHeader && "group/rounded-header",
      className,
    )}
    {...rest}
  >
    {children}
  </tr>
);

export const TrSpacer = () => <tr className="h-2" />;
