import { formatBillingDate } from "@/app/components/page-sections/billing/storagePlan";
import type { DriveSubscription } from "@/app/lib/types/drive-plans";

import { NO_PLAN_RETENTION_DAYS } from "./driveStatusBannerState";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The day an account's files over its storage are deleted, when it can be
 * known, for the plan-ended banners to name.
 *
 * The server's own date comes first: `purge_after` on a free account whose
 * automatic move to a paid plan could not be paid, or on an access key's
 * suspended Drive. Without one, a plan that has ended (no longer active,
 * its `period_end` past) counts {@link NO_PLAN_RETENTION_DAYS} from that end,
 * the window every app states. Anything else, a plan still running included,
 * has no deadline: null, and the banner says the window in days.
 */
export function filesDeletedOn(
  subscription: DriveSubscription | null | undefined,
  now: number = Date.now(),
): string | null {
  if (!subscription) return null;
  const purge = subscription.auto_upgrade?.purge_after ?? subscription.suspension?.purge_after ?? null;
  if (purge) return formatBillingDate(purge);
  if (subscription.active || !subscription.period_end) return null;
  const ended = Date.parse(subscription.period_end);
  if (Number.isNaN(ended) || ended > now) return null;
  return formatBillingDate(new Date(ended + NO_PLAN_RETENTION_DAYS * DAY_MS).toISOString());
}
