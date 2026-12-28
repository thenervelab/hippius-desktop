import { cn } from "@/lib/utils";

import { SKELETON } from "./panelStyles";

export default function InsightsSkeleton() {
  return (
    <div data-testid="insights-loading" className="flex flex-col gap-5" aria-busy="true">
      <div className="flex items-end justify-between">
        <div className={cn(SKELETON, "h-8 w-28")} />
        <div className={cn(SKELETON, "h-7 w-24")} />
      </div>
      <div className={cn(SKELETON, "h-[30px] rounded-[8px]")} />
      <div className="flex flex-col gap-3">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className={cn(SKELETON, "h-10")} />
        ))}
      </div>
    </div>
  );
}
