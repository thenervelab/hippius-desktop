import { formatBillingDate } from "@/app/components/page-sections/billing/storagePlan";
import type { CapacitySource } from "@/app/lib/hooks/api/useStorageOverview";
import type { DriveSubscription } from "@/app/lib/types/drive-plans";

import { NO_PLAN_READ_ONLY_DAYS, PLAN_ENDED_READ_ONLY_DAYS, type ReadOnlyFrom } from "./driveStatusBannerState";

const DAY_MS = 24 * 60 * 60 * 1000;

/** The window that applies: an account with no free storage waits longer. */
export function readOnlyDays(capacitySource?: CapacitySource): number {
  return capacitySource === "none" ? NO_PLAN_READ_ONLY_DAYS : PLAN_ENDED_READ_ONLY_DAYS;
}

/**
 * The day a plan that ends at `periodEnd` leaves the drive read-only,
 * `days` later, as a short date. Null without a usable date.
 */
export function readOnlyDayAfter(periodEnd: string | null | undefined, days: number): string | null {
  if (!periodEnd) return null;
  const end = Date.parse(periodEnd);
  if (Number.isNaN(end)) return null;
  return formatBillingDate(new Date(end + days * DAY_MS).toISOString());
}

/**
 * The day an account over its storage becomes read-only after its plan
 * ended, for the plan-ended banners to name, and whether it has come.
 *
 * Counted from the `period_end` of a plan that has ended (no longer
 * active, its end past): {@link PLAN_ENDED_READ_ONLY_DAYS} for an account
 * that falls back to the free storage, {@link NO_PLAN_READ_ONLY_DAYS} for
 * one with none. Anything else, a plan still running included, has no
 * day: null, and the banner says the window in days.
 */
export function readOnlyDate(
  subscription: DriveSubscription | null | undefined,
  capacitySource?: CapacitySource,
  now: number = Date.now(),
): ReadOnlyFrom | null {
  if (!subscription || subscription.active || !subscription.period_end) return null;
  const ended = Date.parse(subscription.period_end);
  if (Number.isNaN(ended) || ended > now) return null;
  const at = ended + readOnlyDays(capacitySource) * DAY_MS;
  const on = formatBillingDate(new Date(at).toISOString());
  return on ? { on, started: at <= now } : null;
}
