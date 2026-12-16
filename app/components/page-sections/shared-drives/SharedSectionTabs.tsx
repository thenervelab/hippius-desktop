"use client";

import { useRouter } from "next/navigation";

import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { cn } from "@/lib/utils";

export type SharedSectionTab = "drives" | "links";

const TABS = [
  { value: "drives", label: "Shared drives" },
  { value: "links", label: "Shared links" },
] as const;

const ROUTES: Record<SharedSectionTab, string> = {
  drives: "/shared-drives",
  links: "/shares",
};

/**
 * The two pages of the Shared section as one switch under the title, so they
 * read as one place. Each opens its own page, so arrowing past one only moves
 * the focus; Enter opens it.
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
    <SegmentedControl
      ariaLabel="Shared"
      tabs
      activation="manual"
      options={TABS}
      value={current}
      onChange={(tab) => {
        if (tab !== current) router.push(ROUTES[tab]);
      }}
      className={cn("w-[311px]", className)}
    />
  );
}
