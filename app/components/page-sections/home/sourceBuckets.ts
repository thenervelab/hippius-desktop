import type { SourceSummary } from "@/app/lib/hooks/api/useDriveSummaries";
import { formatBytes } from "@/app/lib/utils/formatBytes";

import type { UsageBucket } from "./storage-overview/UsageBars";

type SourceKey = "desktop" | "console" | "mobile" | "other";

/** In the server's order, the order Drive web draws them in too. */
const SOURCES: { key: SourceKey; label: string; colorClass: string }[] = [
  { key: "desktop", label: "Desktop", colorClass: "bg-drive-usage-desktop" },
  { key: "console", label: "Web", colorClass: "bg-drive-usage-web" },
  { key: "mobile", label: "Mobile", colorClass: "bg-drive-usage-mobile" },
  { key: "other", label: "Other", colorClass: "bg-drive-usage-other" },
];

/** A count from the wire: anything that is not a positive number is none. */
const count = (value: number | undefined) =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;

/**
 * The account's files by the app they were uploaded from, for the bar and
 * its legend: the share of each is by number of files, as the storage
 * card's kinds are. What each holds is in its tooltip. "Other" is the files
 * whose app was never recorded, so its note says so.
 */
export function sourceBuckets(summary: SourceSummary | undefined): { buckets: UsageBucket[]; files: number } {
  const buckets = SOURCES.map(({ key, label, colorClass }) => {
    const bytes = count(summary?.[`${key}_bytes`]);
    const stored = bytes > 0 ? `${formatBytes(bytes)} stored` : null;
    const note = key === "other" ? "Uploaded before tracking began." : null;
    return {
      key,
      label,
      colorClass,
      count: count(summary?.[key]),
      detail: (stored && note ? `${stored}. ${note}` : (stored ?? note)) ?? undefined,
    };
  });
  return { buckets, files: buckets.reduce((sum, b) => sum + b.count, 0) };
}
