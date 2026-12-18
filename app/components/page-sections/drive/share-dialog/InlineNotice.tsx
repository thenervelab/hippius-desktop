"use client";

// One inline message recipe for the Share dialog's two sections, in the three
// tones it needs, on the app's banner colours.

import React from "react";
import { AlertCircle, Check } from "lucide-react";
import { Icons } from "@/components/ui";
import { cn } from "@/lib/utils";

export type InlineNoticeTone = "info" | "error" | "success";

const TONE_CLASS: Record<InlineNoticeTone, string> = {
  info: "border-drive-banner-warning-border bg-drive-banner-warning-bg",
  error: "border-drive-banner-danger-border bg-drive-banner-danger-bg",
  success: "border-drive-banner-success-border/40 bg-drive-banner-success-bg",
};

function ToneIcon({ tone }: { tone: InlineNoticeTone }) {
  if (tone === "error") return <AlertCircle className="mt-0.5 size-4 shrink-0 text-drive-danger" />;
  if (tone === "success") {
    return <Check className="mt-0.5 size-4 shrink-0 text-drive-success" />;
  }
  return <Icons.InfoCircle className="mt-0.5 size-4 shrink-0 text-drive-warning" />;
}

export function InlineNotice({
  tone,
  children,
  action,
  className,
}: {
  tone: InlineNoticeTone;
  children: React.ReactNode;
  /** A follow-up the message offers, such as "Upgrade plan". */
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cn("flex items-start gap-2 rounded-lg border p-3", TONE_CLASS[tone], className)}
    >
      <ToneIcon tone={tone} />
      <div className="min-w-0 flex-1">
        <p className="break-words text-xs leading-5 text-drive-text-body">
          {children}
        </p>
        {action ? <div className="mt-2">{action}</div> : null}
      </div>
    </div>
  );
}
