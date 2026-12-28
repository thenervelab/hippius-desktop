/**
 * The Storage & Plan page's shared look and words, ported from Drive web
 * (`drive-billing/storage-plan-styles.ts`, `storage-plan-text.ts` and the
 * plan helpers they read), so both apps say the same thing about a plan.
 *
 * Pure: every function here is display text from data Rust already sent.
 * Nothing in it decides whether a payment can be made.
 */

import {
  currentPlanCode,
  drivePlanLabel,
  hasPaidPlan,
  nextChargeDate,
  type DrivePlan,
  type DriveSubscription,
} from "@/lib/types/drive-plans";

/**
 * The page's card: white on the canvas, one hairline, the panel radius.
 * Every block on the page (usage, balance, plans, payments) sits in one, so
 * they line up as one set.
 */
export const STORAGE_PLAN_CARD = "rounded-panel border border-drive-border bg-drive-surface";

/** A card's 16px heading ("Account Balance", "Plans"). */
export const STORAGE_PLAN_HEADING = "text-body-02 text-drive-text-menu";

/** The quiet 13px line under a figure ("Covers about 6 months of Starter."). */
export const STORAGE_PLAN_NOTE = "text-[13px] leading-[18px] text-drive-text-stat";

/** Geist Mono capitals, 11px: "AUTO TOP UP", "10 GB STORAGE". */
export const STORAGE_PLAN_MONO = "font-mono text-mono-stat uppercase";

/** The id of the plans section, for the buttons that scroll to it. */
export const PLANS_SECTION_ID = "drive-plans-grid";

/** Scroll to the plans, smoothly, without touching the address. */
export function scrollToPlans(): void {
  document
    .getElementById(PLANS_SECTION_ID)
    ?.scrollIntoView({ behavior: "smooth", block: "start" });
}

/** "$2.50": an amount of money that is not a plan's price (a shortfall, a top up). */
export function formatUsd(amount: number): string {
  return `$${(Number.isFinite(amount) ? Math.max(0, amount) : 0).toFixed(2)}`;
}

/** An ISO date-time from the API as a short calendar date, or null. */
export function formatBillingDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

/** "Dec 16": a date where the year would only crowd the line. */
export function formatShortDate(date: Date | null): string | null {
  if (!date || Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

/** The plan's renewals are paid by the card saved at Stripe. */
export function paysByCard(sub: DriveSubscription | undefined | null): boolean {
  return sub?.funding === "card";
}

/** The current plan's catalogue entry, or null when the catalogue has not said. */
export function currentPlanOf(
  subscription: DriveSubscription | undefined,
  plans: DrivePlan[] | undefined,
): DrivePlan | null {
  const code = currentPlanCode(subscription);
  return plans?.find((plan) => plan.code === code) ?? null;
}

/**
 * How long the account balance keeps the plan going, for a paid plan that
 * renews from it: "Covers about 6 months of Starter." Null when the plan
 * renews by card, there is no paid plan, or the balance covers less than a
 * month (the renewal notice says what to do then).
 */
export function balanceCoverLine(
  credits: number | null,
  subscription: DriveSubscription | undefined,
  plans: DrivePlan[] | undefined,
): string | null {
  if (credits === null || !hasPaidPlan(subscription) || paysByCard(subscription)) return null;
  const plan = currentPlanOf(subscription, plans);
  const price = plan?.price_credits_monthly ?? 0;
  if (!plan || !(price > 0)) return null;
  const months = Math.floor(credits / price + 1e-9);
  if (months < 1) return null;
  return `Covers about ${months} ${months === 1 ? "month" : "months"} of ${drivePlanLabel(plan)}.`;
}

/**
 * A plan paid from the balance whose next renewal the balance does not
 * cover: when, and how short the balance is. Null for a card plan, a plan
 * already ending or overdue, an unread balance, or a balance that covers it.
 */
export function renewalShortfall(input: {
  subscription: DriveSubscription | undefined;
  current: DrivePlan | null;
  credits: number | null;
}): { price: number; on: string | null; shortBy: number } | null {
  const { subscription, current, credits } = input;
  if (!subscription?.active || !current || current.is_free || credits === null) return null;
  if (paysByCard(subscription) || subscription.cancel_at_period_end || subscription.status === "past_due") {
    return null;
  }
  const price = current.price_credits_monthly;
  if (!(price > 0) || credits >= price) return null;
  const shortBy = Math.ceil((price - credits) * 100 - 1e-9) / 100;
  return { price, on: formatBillingDate(subscription.period_end), shortBy };
}

/**
 * How the plan is paid, beside the payments: "Paid with card ·· 4242", or
 * from the account balance, then when it renews or ends. Drive web's line;
 * the renewal date is the desktop's own (its old Next charge card), kept
 * here so no fact is lost.
 */
export function paidWithText(subscription: DriveSubscription | undefined): string {
  if (!hasPaidPlan(subscription)) return "No payment method yet";
  const card = paysByCard(subscription);
  const last4 = card ? subscription.card?.saved?.last4 : null;
  const endsIso = subscription.cancel_at_period_end ? subscription.period_end : null;
  const ends = endsIso ? formatShortDate(new Date(endsIso)) : null;
  const how = card
    ? last4
      ? `${ends ? "Card" : "Paid with card"} ·· ${last4}`
      : ends
        ? "Card"
        : "Paid with card"
    : ends
      ? "Account Balance"
      : "Paid from Account Balance";
  if (ends) return `${how} · Ends ${ends}`;
  // A card plan renews itself and may report no date; a date the API has
  // is said, never invented.
  const renews = subscription.period_end
    ? formatShortDate(new Date(subscription.period_end))
    : formatShortDate(nextChargeDate(subscription));
  return renews ? `${how} · Renews ${renews}` : how;
}

/**
 * What the usage card's button offers: Subscribe with no paid plan, Upgrade
 * while a bigger plan exists, nothing on the biggest plan or before the
 * reads have landed.
 */
export function usageOffer(
  subscription: DriveSubscription | undefined,
  plans: DrivePlan[] | undefined,
): "Subscribe" | "Upgrade" | null {
  if (!subscription || !plans) return null;
  if (!hasPaidPlan(subscription)) return plans.some((p) => !p.is_free) ? "Subscribe" : null;
  const current = currentPlanOf(subscription, plans);
  if (!current) return null;
  return plans.some((p) => !p.is_free && p.storage_bytes > current.storage_bytes) ? "Upgrade" : null;
}
