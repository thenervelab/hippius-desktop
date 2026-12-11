"use client";

/**
 * The one Golden Hippo file that differs from the Hippius Drive web app and
 * the console: the app's own buttons, links and colour classes. Every other
 * Golden Hippo component draws its controls through this file, so the rest
 * stays the web apps' code. This is the desktop app's version: the desktop
 * `Button`, links opened in the system browser, and the Drive palette
 * written out for the `.dark` class the app's theme sets.
 */

import { ArrowRight, X } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { openExternalLink } from "@/lib/utils/tauri";

/**
 * Where a prize email or a sign-in email is added: Settings on the console,
 * in the browser. The desktop app has no sign-in methods screen of its own.
 */
export const GH_SIGN_IN_METHODS_URL =
  "https://console.hippius.com/dashboard/settings?section=sign-in-methods#sign-in-methods";

/** The few icons the Golden Hippo pieces draw. */
export const GhIcons = { close: X, arrow: ArrowRight };

/** Colour and type classes for the dialog, the banner and the sidebar card (the Drive palette). */
export const GH_CLASSES = {
  /** An inline card (tests). */
  dialog: "border border-[#e3e3e3] bg-white font-geist text-[#0a0a0a] dark:border-[#313131] dark:bg-[#1f1f1f] dark:text-white",
  /** The words on the design board. */
  board: "font-geist text-[#0a0a0a] dark:text-white",
  /** The card's stage inside the dialog. */
  stage: "bg-[#f5f5f5] dark:bg-[#161616]",
  caption: "text-[#666666] dark:text-[#a3a3a3] [&_b]:text-[#0a0a0a] dark:[&_b]:text-white",
  cardButton:
    "border border-[#e3e3e3] bg-[#fefefe] text-[#0a0a0a] hover:bg-[#f2f2f2] dark:border-[#313131] dark:bg-[#2c2c2c] dark:text-white dark:hover:bg-[#161616]",
  /** The small panel. */
  intro: "border-[#e3e3e3] bg-[#fbfbfb] font-geist text-[#0a0a0a] dark:border-[#313131] dark:bg-[#1f1f1f] dark:text-white",
  introTitle: "text-[22px] font-medium leading-7 tracking-[-0.44px] text-[#18181b] dark:text-[#e3e3e3]",
  introLine: "text-[16px] leading-[22px] text-[rgba(0,0,0,0.55)] dark:text-[rgba(163,163,163,0.78)]",
  introClose: "text-[#0a0a0a] hover:bg-[#f2f2f2] dark:text-white dark:hover:bg-[#161616]",
  dialogTitle: "text-[19px] font-semibold leading-[26px] tracking-[-0.3px] text-balance",
  quiet: "text-[#0a0a0a] dark:text-white",
  side: "bg-[#0a0a0a]/[0.03] dark:bg-white/[0.03]",
  sideTitle: "text-[#0a0a0a] dark:text-white",
  sideLine: "text-[#666666] dark:text-[#a3a3a3]",
  sideLink: "text-[#3167dd] dark:text-[#82a3f0]",
  eyebrow: "font-mono text-[12px] font-medium leading-5 tracking-[-0.24px] uppercase text-[#666666] dark:text-[#a3a3a3]",
  line: "text-[14px] font-medium leading-5 tracking-[-0.28px] text-[#666666] dark:text-[#a3a3a3]",
} as const;

const BUTTON_SIZE = "h-8 px-3 text-sm";

export function GhButton({
  kind = "primary",
  loading,
  className,
  children,
  ...props
}: {
  kind?: "primary" | "secondary";
  loading?: boolean;
  className?: string;
  children: ReactNode;
  type?: "button" | "submit";
  disabled?: boolean;
  onClick?: () => void;
  "aria-pressed"?: boolean;
}) {
  return (
    <Button
      type="button"
      variant={kind === "primary" ? "primary" : "raised"}
      size="auto"
      loading={loading}
      className={cn(BUTTON_SIZE, className)}
      {...props}
    >
      {children}
    </Button>
  );
}

/** A secondary button that opens an outside page in the system browser (Share on X). */
export function GhExternalLinkButton({
  href,
  className,
  testId,
  children,
}: {
  href: string;
  className?: string;
  testId?: string;
  children: ReactNode;
}) {
  return (
    <Button
      type="button"
      data-testid={testId}
      variant="raised"
      size="auto"
      className={cn(BUTTON_SIZE, className)}
      onClick={() => void openExternalLink(href)}
    >
      {children}
    </Button>
  );
}

export function GhDismissButton({ label, onClick, className }: { label: string; onClick: () => void; className?: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn(
        "inline-flex size-8 items-center justify-center rounded-lg text-[#0a0a0a] transition-colors hover:bg-[#f2f2f2] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3167dd]/40 dark:text-white dark:hover:bg-[#2c2c2c]",
        className,
      )}
    >
      <X aria-hidden className="size-4" />
    </button>
  );
}
