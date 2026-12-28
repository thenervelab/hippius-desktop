/**
 * What each plan card offers, and what a plan write's answer means: Drive
 * web's rules (`lib/drive-backend-billing.ts`), so both apps offer the same
 * thing on the same account.
 *
 * Two kinds of subscription reach this page. A chain-billed one is written
 * and then waited for until the read agrees. A backend-billed one
 * (`billed_by: "backend"`) answers with its final state at once, books a
 * downgrade or a cancel for the period's end, and can be resumed or kept by
 * choosing the current plan again. Every helper here answers as before for a
 * subscription that does not say `billed_by: "backend"`.
 */

import {
  currentPlanCode,
  hasNoFreeTier,
  isUpgrade,
  type DrivePlan,
  type DriveSubscription,
} from "@/lib/types/drive-plans";

import { formatBillingDate } from "@/components/page-sections/billing/storagePlan";

/** What the button on a card does, decided here and passed down. */
export type DrivePlanAction =
  | "current" // already on this plan
  | "subscribe" // no paid plan yet
  | "upgrade" // has a smaller plan
  | "downgrade" // has a larger plan
  | "cancel" // the paid plan held (its menu cancels it), or Free beside it (choosing Free cancels)
  | "resume" // a backend plan set to end: keep it after all
  | "keep" // a backend plan with a move down booked: undo the move
  | "scheduled" // the plan a booked move down lands on
  | "none"; // Free with nothing to do

/** True for an active subscription the backend bills (not the chain). */
export function isBackendBilled(sub: DriveSubscription | undefined | null): boolean {
  return !!sub?.active && sub.billed_by === "backend";
}

/** The card action a backend plan overrides, or null to keep the default. */
export function backendActionFor(
  sub: DriveSubscription | undefined,
  planCode: string,
): "resume" | "keep" | "scheduled" | null {
  if (!sub || !isBackendBilled(sub)) return null;
  if (planCode === sub.plan) {
    if (sub.cancel_at_period_end) return "resume";
    if (sub.pending_plan) return "keep";
    return null;
  }
  if (sub.pending_plan && planCode === sub.pending_plan) return "scheduled";
  return null;
}

/**
 * The account holds a paid plan to move from. Free is not one, even as an
 * active row (a backend-billed account on Free reads `active: true`), and
 * neither is a Free row the server says grants nothing: from either, a paid
 * plan is a new subscription, with the card offered.
 */
export function holdsPaidDrivePlan(
  sub: DriveSubscription | undefined,
  plans: DrivePlan[] | undefined,
): boolean {
  if (!sub?.active || hasNoFreeTier(sub)) return false;
  if (sub.plan === "free") return false;
  return !plans?.find((p) => p.code === sub.plan)?.is_free;
}

/** What a plan's card offers, given the subscription and the catalogue. */
export function drivePlanAction(
  sub: DriveSubscription | undefined,
  plans: DrivePlan[] | undefined,
  plan: DrivePlan,
): DrivePlanAction {
  const backend = backendActionFor(sub, plan.code);
  if (backend) return backend;
  const code = currentPlanCode(sub);
  if (plan.code === code) return plan.is_free ? "none" : "cancel";
  if (plan.is_free) return "none";
  if (!holdsPaidDrivePlan(sub, plans)) return "subscribe";
  const current = plans?.find((p) => p.code === code);
  return isUpgrade(current, plan) ? "upgrade" : "downgrade";
}

/**
 * Which write buys a plan from the balance. From an active Free row it is a
 * change of that row; POST is for an account with no row (or one that
 * grants nothing).
 */
export function drivePlanWriteIsSubscribe(
  sub: DriveSubscription | undefined,
  action: DrivePlanAction,
): boolean {
  return action === "subscribe" && !(sub?.active && !hasNoFreeTier(sub));
}

/** The plan whose purchase or upgrade fee is still being charged, if any. */
export function pendingPaymentPlan(sub: DriveSubscription | undefined): string | null {
  if (!sub || !isBackendBilled(sub)) return null;
  return sub.pending_purchase?.plan ?? null;
}

export type DrivePlanWriteOutcome =
  | { kind: "granted" }
  | { kind: "awaiting-chain" }
  | { kind: "payment-pending"; message: string }
  | { kind: "scheduled"; message: string }
  | { kind: "unchanged"; message: string };

/**
 * What a plan write's answer means. A backend-billed answer is final, so
 * what happened is read from it; a chain write has to be waited for. An
 * answer that is not a subscription at all (an older API answering 202 with
 * nothing) reads as one to wait for, as every write did before.
 */
export function drivePlanWriteOutcome(
  out: DriveSubscription | null | undefined,
  plan: DrivePlan,
): DrivePlanWriteOutcome {
  if (!out || !isBackendBilled(out)) return { kind: "awaiting-chain" };
  if (out.plan === plan.code && !out.pending_plan) return { kind: "granted" };
  if (out.pending_purchase?.plan === plan.code) {
    return {
      kind: "payment-pending",
      message: `Payment pending: the ${plan.name} plan starts once its fee is charged.`,
    };
  }
  if (out.pending_plan === plan.code) {
    const at = formatBillingDate(out.period_end);
    return {
      kind: "scheduled",
      message: at
        ? `Your plan changes to ${plan.name} on ${at}.`
        : `Your plan changes to ${plan.name} at the end of this period.`,
    };
  }
  return {
    kind: "unchanged",
    message: "Your plan did not change. Refresh the page to see where it stands.",
  };
}

/** "Dec 16" for a card's pill, or null. */
export function pillDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/**
 * The pill a card carries while something is booked for the period's end:
 * "Ends Dec 16" on the plan that ends, "From Dec 16" on the one that
 * follows it. None otherwise.
 */
export function planBadge(
  sub: DriveSubscription | undefined,
  plan: DrivePlan,
  ownAction: DrivePlanAction,
  currentAction: DrivePlanAction | null,
): { text: string; tone: "warning" | "neutral" | "accent" } | null {
  const date = isBackendBilled(sub) ? pillDate(sub?.period_end) : null;
  if (!date) return null;
  if (ownAction === "resume") return { text: `Ends ${date}`, tone: "warning" };
  if (ownAction === "scheduled") return { text: `From ${date}`, tone: "accent" };
  if (plan.is_free && currentAction === "resume") return { text: `From ${date}`, tone: "neutral" };
  return null;
}
