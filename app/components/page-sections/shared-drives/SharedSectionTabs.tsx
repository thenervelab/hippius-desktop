"use client";

import React from "react";
import { useRouter } from "next/navigation";

import UnderlineTabs from "@/components/ui/tabs/UnderlineTabs";
import { cn } from "@/lib/utils";

type SharedSectionTab = "drives" | "links";

const TABS = [
  { key: "drives", label: "Drives" },
  { key: "links", label: "Links" },
] as const;

const ROUTES: Record<SharedSectionTab, string> = {
  drives: "/shared-drives",
  links: "/shares",
};

/**
 * The two pages of the Shared section, Drives and Links, as one tab strip at
 * the top of each, so they read as one place. Each tab opens its own page.
 */
export default function SharedSectionTabs({
  current,
  className,
}: {
  current: SharedSectionTab;
  className?: string;
}) {
  const router = useRouter();
  return (
    <div className={cn("w-full", className)}>
      <UnderlineTabs
        tabs={TABS}
        value={current}
        ariaLabel="Shared"
        onChange={(key) => {
          if (key !== current) router.push(ROUTES[key]);
        }}
      />
    </div>
  );
}
