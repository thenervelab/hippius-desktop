import * as React from "react";
import { Slot, Slottable } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The redesign's buttons, ported from the Drive web app (src/components/ui/
 * Button.tsx). A caller picks a variant and a size and adds nothing but
 * layout (`w-full`, `flex-1`, `ml-auto`, margins). A different look is a new
 * variant here, not classes at the call site.
 *
 * Drive variants
 * - primary          the one main action (Create, Save)
 * - secondary        the raised white control (Cancel in a card, toolbars)
 * - white            the design's flat white button, no shadow: + New
 * - plain            flat white with a hairline: Cancel beside a confirm
 * - accent           accent text on a faint accent fill (Upgrade, Copy link)
 * - ghost            no fill until hovered
 * - link             accent text that underlines on hover, no box at all
 * - soft             dark text on a flat grey fill, no border
 * - destructiveSoft  red text on a pale red fill. Drive web calls this one
 *                    `destructive`; here that name keeps its older meaning,
 *                    the solid red button, so existing screens do not change.
 * - destructiveSolid the loud one: a modal confirm's answer, Empty Trash
 * - inverse          the text colour as the fill
 * - method           flat grey, no border: a sign-in method
 *
 * Older desktop names, drawn in the redesign's colours until their screens
 * are moved to the names above: default and defaultStable and raised
 * (secondary), primaryLight and primaryOutline (accent), destructive (the
 * solid red), warning (solid amber) and subtle (the tray's quiet fill).
 *
 * Drive sizes
 * - regular  36px, 16px text: page header actions
 * - compact  32px, 14px text: toolbars, rows, panels
 * - xs       30px, 14px text: floating card footers
 * - mini     28px, 12px text: inline row and pill actions
 * - bar      30px, 16px regular text
 * - gate     42px, 14px text, full width: the main action of a dialog or gate
 * - method   40px, 14px text, full width: a sign-in method in a stack
 *
 * Older desktop sizes keep their metrics (`default`, `auto`, `sm`, `icon`,
 * `noStyle`), and `default` stays the default size and variant, so a button
 * with no props renders as it is laid out today. Pass a Drive size when
 * porting a Drive screen.
 *
 * Icon-only buttons are `IconButton`.
 */
export const BUTTON_VARIANTS = [
  "primary",
  "secondary",
  "white",
  "plain",
  "accent",
  "ghost",
  "link",
  "soft",
  "destructiveSoft",
  "destructiveSolid",
  "inverse",
  "method",
  "default",
  "defaultStable",
  "raised",
  "primaryLight",
  "primaryOutline",
  "destructive",
  "warning",
  "subtle",
] as const;
export type ButtonVariant = (typeof BUTTON_VARIANTS)[number];

export const BUTTON_SIZES = [
  "regular",
  "compact",
  "xs",
  "mini",
  "bar",
  "gate",
  "method",
  "default",
  "auto",
  "sm",
  "icon",
  "noStyle",
] as const;
export type ButtonSize = (typeof BUTTON_SIZES)[number];

const SECONDARY =
  "border-drive-border bg-drive-raised text-drive-text shadow-raised-bevel hover:bg-drive-row-active";
const ACCENT =
  "border-drive-accent bg-drive-accent-soft text-drive-accent-link hover:bg-drive-accent/[0.3]";
/**
 * A filled button keeps a 2px gap between itself and its focus ring: a
 * ring flush against a blue fill is the same blue, so it would not show.
 * The gap has to be painted: Tailwind draws the offset as a box-shadow
 * over the ring, so a transparent offset lets the ring show through and
 * the gap disappears. It takes the card colour, which filled buttons sit
 * on (plan cards, dialogs, panels); on the page canvas the difference is
 * a few shades of grey.
 */
const FILLED_FOCUS_GAP = "focus-visible:ring-offset-2 focus-visible:ring-offset-drive-surface";
const DESTRUCTIVE_SOLID = `border-drive-danger-fill bg-drive-danger-fill text-drive-on-accent hover:brightness-[0.92] ${FILLED_FOCUS_GAP}`;

/** Colours only: shared with `IconButton`, which brings its own sizes. */
export const BUTTON_VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: `border-drive-accent bg-drive-accent text-drive-on-accent hover:brightness-[0.92] ${FILLED_FOCUS_GAP}`,
  secondary: SECONDARY,
  // Figma's + New: #fefefe on a #e3e3e3 hairline, no shadow. It stays
  // highlighted while its menu is open.
  white:
    "border-drive-border bg-drive-raised text-drive-text hover:bg-drive-nav-active data-[state=open]:bg-drive-nav-active focus-visible:ring-drive-accent",
  plain:
    "border-drive-border-strong bg-drive-surface text-drive-text-menu hover:bg-drive-row-active",
  accent: ACCENT,
  ghost:
    "border-transparent bg-transparent text-drive-text hover:bg-drive-row-active",
  link: "border-transparent bg-transparent text-drive-accent-link hover:underline",
  // The grey that pairs with `destructiveSoft`: the muted fill in light, the
  // raised one in dark, where the muted fill is darker than a row.
  soft: "border-transparent bg-drive-muted text-drive-text-menu hover:bg-drive-nav-active dark:bg-drive-raised dark:hover:bg-drive-nav-active",
  destructiveSoft:
    "border-transparent bg-drive-danger-soft text-drive-danger hover:bg-drive-danger/[0.16]",
  destructiveSolid: DESTRUCTIVE_SOLID,
  inverse:
    "border-drive-text bg-drive-text text-drive-canvas hover:brightness-[0.88]",
  method:
    "border-transparent bg-drive-method text-drive-text hover:bg-drive-method-hover",
  // Older desktop names. They carry their own radius because their sizes
  // (`auto` above all) never set one.
  default: cn(SECONDARY, "rounded-lg"),
  defaultStable: cn(SECONDARY, "rounded-lg"),
  raised: cn(SECONDARY, "rounded-lg"),
  primaryLight: cn(ACCENT, "rounded-lg"),
  primaryOutline: cn(ACCENT, "rounded-lg"),
  destructive: cn(DESTRUCTIVE_SOLID, "rounded-lg"),
  warning:
    "rounded-lg border-drive-warning bg-drive-warning text-drive-on-accent hover:brightness-[0.92]",
  // The tray popover's quiet control: a 6% fill, no border.
  subtle:
    "rounded-[12px] border-transparent bg-[#0000000F] text-drive-text hover:bg-[#00000014] dark:bg-white/[0.06] dark:hover:bg-white/10",
};

/**
 * Shared by `Button` and `IconButton`: type, focus ring, disabled state. The
 * border is always drawn (transparent where the design has none) so every
 * variant at one size has the same height.
 */
export const BUTTON_BASE_CLASSES =
  "font-geist relative inline-flex cursor-pointer select-none items-center justify-center whitespace-nowrap border font-medium transition-[background-color,border-color,color,filter] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50";

/** The sizes this file brings over from Drive web; the rest are older desktop ones. */
const DRIVE_SIZES: ReadonlySet<ButtonSize> = new Set([
  "regular",
  "compact",
  "xs",
  "mini",
  "bar",
  "gate",
  "method",
]);

const buttonVariants = cva(BUTTON_BASE_CLASSES, {
  variants: {
    variant: BUTTON_VARIANT_CLASSES,
    size: {
      regular: "h-9 gap-1.5 rounded-lg px-4 text-body-02",
      compact: "h-8 gap-1.5 rounded-lg px-3 text-body-03",
      xs: "h-[30px] gap-1.5 rounded-md px-3 text-body-03",
      mini: "h-7 gap-1 rounded-md px-2.5 text-body-04",
      bar: "h-[30px] gap-1.5 rounded-lg px-2.5 text-[16px] font-normal leading-[1.109] tracking-[-0.32px]",
      gate: "h-[42px] w-full gap-2 rounded-lg px-4 text-body-03",
      method: "h-10 w-full gap-3 rounded-lg px-3.5 text-body-03",
      // Older desktop sizes, metrics unchanged.
      default: "text-lg tracking-[-0.36px] px-4",
      auto: "",
      sm: "h-9 px-3 text-sm",
      icon: "h-10 w-10 p-0",
      // A bare clickable wrapper: no padding, no height and no border, so it
      // takes exactly its content's box.
      noStyle: "p-0 h-auto border-0",
    } satisfies Record<ButtonSize, string>,
  },
  // A link keeps the size's type but has no box: no height, no padding.
  compoundVariants: [
    { variant: "link", class: "h-auto px-0" },
    // The older sizes set no radius, and these variants leave it to the size:
    // without this, such a button is drawn with square corners.
    {
      variant: [
        "primary",
        "secondary",
        "white",
        "plain",
        "accent",
        "ghost",
        "soft",
        "destructiveSoft",
        "destructiveSolid",
        "inverse",
        "method",
      ],
      size: ["default", "auto", "sm", "icon"],
      class: "rounded-lg",
    },
  ],
  defaultVariants: {
    variant: "default",
    size: "default",
  },
});

type BaseProps = VariantProps<typeof buttonVariants> & {
  className?: string;
  children?: React.ReactNode;
  asChild?: boolean;
  /**
   * Shows a spinner before the label and disables the button. Use for
   * in-flight submit/create actions so users get feedback and can't
   * double-submit.
   */
  loading?: boolean;
  /**
   * @deprecated The older design's hover corner dots and texture. The
   * redesign draws neither; these are accepted so existing callers compile,
   * and ignored.
   */
  dotSize?: number;
  /** @deprecated See `dotSize`. */
  dotColor?: React.CSSProperties["borderColor"];
  /** @deprecated See `dotSize`. */
  texture?: boolean;
  /** @deprecated See `dotSize`. */
  textureColor?: string;
  /** @deprecated See `dotSize`. */
  textureOpacity?: number;
  /** @deprecated See `dotSize`. */
  textureSize?: number;
  /** @deprecated See `dotSize`. */
  textureLineWidth?: number;
  /** @deprecated See `dotSize`. */
  textureClassName?: string;
};

type AsLinkProps = BaseProps & {
  asLink: true;
  href: string;
  target?: string;
  rel?: string;
};

type AsButtonProps = BaseProps & {
  asLink?: false;
  href?: never;
} & React.ButtonHTMLAttributes<HTMLButtonElement>;

export type ButtonProps = AsLinkProps | AsButtonProps;

const Button = React.forwardRef<
  HTMLButtonElement | HTMLAnchorElement,
  ButtonProps
>(
  (
    {
      className,
      variant,
      size,
      asChild = false,
      children,
      loading = false,
      dotSize: _dotSize,
      dotColor: _dotColor,
      texture: _texture,
      textureColor: _textureColor,
      textureOpacity: _textureOpacity,
      textureSize: _textureSize,
      textureLineWidth: _textureLineWidth,
      textureClassName: _textureClassName,
      ...props
    },
    ref,
  ) => {
    void _dotSize;
    void _dotColor;
    void _texture;
    void _textureColor;
    void _textureOpacity;
    void _textureSize;
    void _textureLineWidth;
    void _textureClassName;

    const classes = cn(buttonVariants({ variant, size }), className);
    // Drive sizes space the spinner with their own gap; the older sizes have
    // none, so the spinner brings its margin.
    const spinner = (
      <Loader2
        aria-hidden="true"
        className={cn(
          "size-[1em] shrink-0 animate-spin",
          !DRIVE_SIZES.has(size ?? "default") && "mr-2",
        )}
      />
    );

    if ("asLink" in props && props.asLink) {
      const { asLink, href, target, rel, ...rest } = props as AsLinkProps;
      void asLink;
      return (
        <Link
          href={href}
          target={target}
          rel={rel}
          className={classes}
          ref={ref as React.Ref<HTMLAnchorElement>}
          aria-busy={loading || undefined}
          aria-disabled={loading || undefined}
          {...(rest as object)}
        >
          {loading ? spinner : null}
          {children}
        </Link>
      );
    }

    const { asLink, disabled, ...buttonProps } = props as AsButtonProps;
    void asLink;
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        className={classes}
        ref={ref as React.Ref<HTMLButtonElement>}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        {...buttonProps}
      >
        {loading && !asChild ? spinner : null}
        {/* Slot takes exactly one child; Slottable marks which one. */}
        {asChild ? <Slottable>{children}</Slottable> : children}
      </Comp>
    );
  },
);

Button.displayName = "Button";

export default Button;

export { Button, buttonVariants };
