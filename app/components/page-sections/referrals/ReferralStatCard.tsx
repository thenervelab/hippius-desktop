"use client";

import React, { useMemo, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import MiniBarChart, { type ChartDataPoint } from "./MiniBarChart";
import Skeleton from "@/components/ui/SkeletonLoader";
import HomepageChartSelect from "@/components/ui/HomepageChartSelect";

/* Single stat card on the referrals dashboard, in the Drive web card look. */

const TIME_RANGE_OPTIONS = [
  { value: "last7days", label: "THIS WEEK" },
  { value: "last30days", label: "LAST 30 DAYS" },
  { value: "last60days", label: "LAST 60 DAYS" },
  { value: "year", label: "1 YEAR" },
  { value: "max", label: "MAX" },
];

/** Build date-bucketed chart data from raw seed values based on the
 *  selected range. Mirrors web's buildChartData exactly so the same
 *  PLACEHOLDER_CHART seeds produce identical labels across both
 *  clients. */
function buildChartData(
  seedValues: number[],
  timeRange: string,
): ChartDataPoint[] {
  const now = new Date();

  let bucketCount: number;
  let getDate: (index: number, total: number) => Date;
  let formatLabel: (d: Date) => string;

  switch (timeRange) {
    case "last7days": {
      bucketCount = 7;
      getDate = (i) => {
        const d = new Date(now);
        d.setDate(d.getDate() - (bucketCount - 1 - i));
        return d;
      };
      formatLabel = (d) =>
        `${d.toLocaleDateString("en-US", { weekday: "long" })}, ${d.toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
      break;
    }
    case "last30days": {
      bucketCount = 30;
      getDate = (i) => {
        const d = new Date(now);
        d.setDate(d.getDate() - (bucketCount - 1 - i));
        return d;
      };
      formatLabel = (d) =>
        d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
      break;
    }
    case "last60days": {
      bucketCount = 30;
      getDate = (i) => {
        const d = new Date(now);
        d.setDate(d.getDate() - (bucketCount - 1 - i) * 2);
        return d;
      };
      formatLabel = (d) =>
        d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
      break;
    }
    case "year": {
      bucketCount = 12;
      getDate = (i) => {
        const d = new Date(now);
        d.setMonth(d.getMonth() - (bucketCount - 1 - i));
        d.setDate(1);
        return d;
      };
      formatLabel = (d) =>
        d.toLocaleDateString("en-US", { month: "short", year: "numeric" });
      break;
    }
    default: {
      bucketCount = seedValues.length;
      getDate = (i) => {
        const d = new Date(now);
        d.setMonth(d.getMonth() - (bucketCount - 1 - i));
        d.setDate(1);
        return d;
      };
      formatLabel = (d) =>
        d.toLocaleDateString("en-US", { month: "short", year: "numeric" });
      break;
    }
  }

  const result: ChartDataPoint[] = [];
  for (let i = 0; i < bucketCount; i++) {
    const date = getDate(i, bucketCount);
    const seedIdx = i % seedValues.length;
    result.push({
      value: seedValues[seedIdx],
      label: formatLabel(date),
    });
  }
  return result;
}

interface ReferralStatCardProps {
  icon: ReactNode;
  label: string;
  value: string | number;
  unit: string;
  chartData: number[];
  isLoading?: boolean;
  className?: string;
}

const ReferralStatCard: React.FC<ReferralStatCardProps> = ({
  icon,
  label,
  value,
  unit,
  chartData,
  isLoading = false,
  className,
}) => {
  const [timeRange, setTimeRange] = useState("max");

  const dateChartData = useMemo(
    () => buildChartData(chartData, timeRange),
    [chartData, timeRange],
  );

  return (
    <section
      aria-label={label}
      className={cn(
        "flex w-full min-w-0 flex-col gap-4 rounded-lg border border-drive-border bg-drive-surface p-4 shadow-bevel",
        className,
      )}
    >
      {/* Icon and label on the left, range filter on the right. */}
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex min-w-0 items-center gap-2 text-body-03 text-drive-text-menu">
          <span
            aria-hidden
            className="inline-flex shrink-0 text-drive-accent [&>svg]:size-4"
          >
            {icon}
          </span>
          <span className="truncate">{label}</span>
        </h2>
        <HomepageChartSelect
          options={TIME_RANGE_OPTIONS}
          value={timeRange}
          onValueChange={setTimeRange}
        />
      </div>

      {/* The figure on the left, the sparkline on the right, both on the
          bottom edge. */}
      <div className="flex w-full flex-1 items-end justify-between gap-3">
        <div className="flex shrink-0 flex-col items-start justify-end gap-0.5">
          {isLoading ? (
            <div className="flex h-[79px] flex-col justify-end gap-1.5">
              <Skeleton width={72} height={16} className="rounded-md" />
              <Skeleton width={100} height={36} className="rounded-md" />
            </div>
          ) : value !== null && value !== undefined && value !== "" ? (
            <div className="flex items-baseline gap-1.5">
              <span className="text-[28px] font-semibold leading-[34px] tracking-[-0.56px] tabular-nums text-drive-text-menu">
                {value}
              </span>
              {unit && (
                <span className="text-body-04 text-drive-text-stat">
                  {unit}
                </span>
              )}
            </div>
          ) : null}
        </div>

        <MiniBarChart
          data={dateChartData}
          height={79}
          isLoading={isLoading}
          tooltipLabel={label}
          className="max-w-[55%] flex-1"
        />
      </div>
    </section>
  );
};

export default ReferralStatCard;
