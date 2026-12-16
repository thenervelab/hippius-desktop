"use client";

import React, { forwardRef, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Info, Loader2, X, XCircle, type LucideIcon } from "lucide-react";

import { cn } from "@/lib/utils";

export type BannerTone = "success" | "info" | "warning" | "danger";

/**
 * A fill, a line and a text colour per tone, as Drive web's plan banners
 * draw them. Title, text and icon all take the tone's text colour.
 */
const TONE: Record<BannerTone, { box: string; text: string; icon: LucideIcon }> = {
  success: {
    box: "border-drive-banner-success-border bg-drive-banner-success-bg",
    text: "text-drive-banner-success-text",
    icon: CheckCircle2,
  },
  info: {
    box: "border-drive-banner-info-border/40 bg-drive-banner-info-bg",
    text: "text-drive-banner-info-text",
    icon: Info,
  },
  warning: {
    box: "border-drive-banner-warning-border bg-drive-banner-warning-bg",
    text: "text-drive-banner-warning-text",
    icon: AlertTriangle,
  },
  danger: {
    box: "border-drive-banner-danger-border bg-drive-banner-danger-bg",
    text: "text-drive-banner-danger-text",
    icon: XCircle,
  },
};

export interface BannerProps extends Omit<React.HTMLAttributes<HTMLElement>, "title"> {
  tone: BannerTone;
  title: ReactNode;
  /** `id` for the title, when the region is named by it. */
  titleId?: string;
  /** Replaces the tone's icon. */
  icon?: LucideIcon;
  /** Something is still under way: a spinner in the icon's place. */
  busy?: boolean;
  /** The text under the title. */
  children?: ReactNode;
  /** `xs` buttons on the right; they wrap under the text in a narrow column. */
  actions?: ReactNode;
  /** Shows a close button. `dismissLabel` is what it is called. */
  onDismiss?: () => void;
  dismissLabel?: string;
}

/**
 * The app's one banner: a message over the page about the account, the
 * connection or a drive, with up to a few answers. Green is done, blue is
 * under way, amber needs an answer and red is a stop.
 */
const Banner = forwardRef<HTMLElement, BannerProps>(function Banner(
  { tone, title, titleId, icon, busy = false, children, actions, onDismiss, dismissLabel = "Dismiss", className, ...rest },
  ref,
) {
  const styles = TONE[tone];
  const Icon = icon ?? styles.icon;
  return (
    <section
      ref={ref}
      className={cn(
        "flex items-center gap-3 rounded-[10px] border py-3 pl-4 pr-3 font-geist",
        styles.box,
        className,
      )}
      {...rest}
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-x-4 gap-y-3">
        {/* Grows from 16rem, so in a narrow column the buttons drop below
            the text instead of squeezing it. */}
        <div className={cn("flex min-w-0 flex-[1_1_16rem] gap-2.5", styles.text)}>
          {busy ? (
            <Loader2 aria-hidden className="mt-0.5 size-4 shrink-0 motion-safe:animate-spin" />
          ) : (
            <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />
          )}
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <p id={titleId} className="text-body-03">
              {title}
            </p>
            {children ? <div className="text-[13px] leading-[18px]">{children}</div> : null}
          </div>
        </div>
        {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      {onDismiss ? (
        <button
          type="button"
          onClick={onDismiss}
          aria-label={dismissLabel}
          className={cn(
            "flex size-7 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-[#000]/[0.06] dark:hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40",
            styles.text,
          )}
        >
          <X aria-hidden className="size-4" />
        </button>
      ) : null}
    </section>
  );
});

export default Banner;
