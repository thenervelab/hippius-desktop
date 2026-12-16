"use client";

import { GLASS_PRIMARY } from "@/app/lib/capture/glass";
import type { useCapturePlan } from "@/app/lib/capture/capturePlan";

/** The line's id, for the Capture button it explains. */
export const PLAN_STATUS_ID = "capture-plan-status";

/**
 * The plan is being read, or could not be: nothing is captured on a plan that
 * is not known. Rust words the line and picks the way out.
 */
export default function PlanStatusLine({
  plan,
  dragRegion,
  className,
  onUpgrade,
}: {
  plan: ReturnType<typeof useCapturePlan>;
  /** The bar's drag attributes, where its empty parts move the window. */
  dragRegion: object;
  className: string;
  onUpgrade: () => void;
}) {
  return (
    <div
      {...dragRegion}
      id={PLAN_STATUS_ID}
      aria-live="polite"
      data-testid="capture-plan-status"
      className={`${className} flex flex-wrap items-center justify-center gap-x-3 gap-y-1 rounded-field bg-black/70 px-3 py-1.5 text-center text-[12.5px] text-white/90 shadow-lg`}
    >
      {plan.status.state === "checking" && (
        <span aria-hidden className="size-3 shrink-0 animate-spin rounded-full border-2 border-white/30 border-t-white motion-reduce:animate-none" />
      )}
      <span>{plan.status.message}</span>
      {plan.status.action === "retry" && (
        <button type="button" onClick={plan.retry} className={`rounded-chip px-2.5 py-1 text-[12.5px] ${GLASS_PRIMARY}`}>
          Retry
        </button>
      )}
      {plan.status.action === "upgrade" && (
        <button type="button" onClick={onUpgrade} className={`rounded-chip px-2.5 py-1 text-[12.5px] ${GLASS_PRIMARY}`}>
          Upgrade
        </button>
      )}
    </div>
  );
}
