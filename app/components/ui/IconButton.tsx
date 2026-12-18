import * as React from "react";
import { Slot } from "@radix-ui/react-slot";

import {
  BUTTON_BASE_CLASSES,
  BUTTON_VARIANT_CLASSES,
  type ButtonVariant,
} from "@/components/ui/button";
import { cn } from "@/lib/utils";

const ICON_BUTTON_SIZES = {
  /** 36px: beside a `regular` button. */
  regular: "size-9 rounded-lg [&>svg]:size-[18px]",
  /** 32px: toolbars, rows and panel headers (the default). */
  compact: "size-8 rounded-lg [&>svg]:size-4",
  /** 28px: inside a dense row. */
  xs: "size-7 rounded-md [&>svg]:size-4",
  /** 27px: the top bar's raised bell (Figma "Inner Content Right"). */
  bar: "size-[27px] rounded-[7px] [&>svg]:size-[13px]",
} as const;

export type IconButtonSize = keyof typeof ICON_BUTTON_SIZES;

export interface IconButtonProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "aria-label"> {
  /** What the button does, read out by screen readers ("Copy link"). */
  label: string;
  /** The icon. Sized by the button unless it sets its own `size-*`. */
  children: React.ReactNode;
  variant?: Extract<ButtonVariant, "ghost" | "secondary" | "plain" | "destructiveSoft">;
  size?: IconButtonSize;
  /** Shows the label as the native tooltip too. */
  showTitle?: boolean;
  /** Render the one child (a link) with the button's look instead. */
  asChild?: boolean;
}

/**
 * Ported from the Drive web app. Its `destructive` is `destructiveSoft` here
 * (see `Button`).
 *
 * A square, icon-only button with the same colours as `Button`. The label is
 * required, so no icon button ships without a name.
 */
const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  (
    {
      label,
      children,
      variant = "ghost",
      size = "compact",
      showTitle = false,
      className,
      type = "button",
      title,
      asChild = false,
      ...props
    },
    ref,
  ) => {
    const Comp = asChild ? Slot : "button";
    return (
    <Comp
      ref={ref}
      type={asChild ? undefined : type}
      aria-label={label}
      title={showTitle ? label : title}
      className={cn(
        BUTTON_BASE_CLASSES,
        BUTTON_VARIANT_CLASSES[variant],
        "shrink-0 p-0",
        variant === "ghost" && "text-drive-icon hover:text-drive-text",
        ICON_BUTTON_SIZES[size],
        className,
      )}
      {...props}
    >
      {children}
    </Comp>
    );
  },
);

IconButton.displayName = "IconButton";

export default IconButton;
