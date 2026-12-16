"use client";

import type { ReactNode } from "react";
import { useRouter } from "next/navigation";
import { openUrl } from "@tauri-apps/plugin-opener";
import { BarChart3, Sparkles } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { BILLING_ROUTE } from "@/app/lib/routes";

import { COMPARE_PLANS, PRICING_URL, SAMPLE_LABEL, UPGRADE_PLAN } from "./insightsView";
import { HAIRLINE, STRONG } from "./panelStyles";

/**
 * The locked part of the panel: what it holds is drawn blurred, hidden from
 * assistive tech and unreachable by keyboard or pointer, under one prompt,
 * with a "Sample data" label in its corner so the made-up numbers are never
 * read as the link's. Both sit in one grid cell, so the box is as tall as
 * the taller of the two.
 */
export default function Locked({
  children,
  title,
  body,
  onUpgrade,
}: {
  children: ReactNode;
  title: string;
  body: string;
  onUpgrade: () => void;
}) {
  const router = useRouter();
  return (
    <div
      data-testid="insights-locked"
      className={cn("relative grid overflow-hidden rounded-[12px] border bg-drive-surface", HAIRLINE)}
    >
      <div aria-hidden="true" inert className="pointer-events-none col-start-1 row-start-1 select-none opacity-60 blur-[5px]">
        {children}
      </div>
      <div
        className={cn(
          "col-start-1 row-start-1 flex items-center justify-center p-4",
          "bg-gradient-to-b from-drive-surface/30 via-drive-surface/85 to-drive-surface",
        )}
      >
        <span
          data-testid="insights-sample-label"
          className="absolute left-3 top-3 inline-flex h-5 items-center rounded-full border border-drive-border bg-drive-surface px-2 text-[11px] font-medium text-drive-text-body"
        >
          {SAMPLE_LABEL}
        </span>
        <div className="flex max-w-[290px] flex-col items-center gap-2 text-center">
          <span
            aria-hidden
            className="mb-1 flex size-[38px] items-center justify-center rounded-[11px] bg-drive-accent/10 text-drive-accent-link"
          >
            <BarChart3 className="size-[18px]" />
          </span>
          <p className={cn("text-[14px] font-semibold", STRONG)}>{title}</p>
          <p className="text-[12.5px] leading-5 text-drive-text-body">{body}</p>
          <div className="mt-1 flex flex-wrap justify-center gap-2">
            <Button
              variant="primary"
              size="compact"
              className="gap-1.5"
              onClick={() => {
                onUpgrade();
                router.push(BILLING_ROUTE);
              }}
            >
              <Sparkles className="size-3.5" aria-hidden />
              {UPGRADE_PLAN}
            </Button>
            <Button
              variant="secondary"
              size="compact"
              onClick={() => void openUrl(PRICING_URL).catch(() => toast.error("Couldn't open the plans page."))}
            >
              {COMPARE_PLANS}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
