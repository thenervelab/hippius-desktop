
/**
 * Drive storage plans (`/api/drive/...`).
 *
 * These are the new per-account storage subscriptions, separate from the
 * Stripe credit top-ups on the Billing page: a plan grants storage, a top-up
 * adds credits. A credits-rail plan is paid *out of* that credit balance.
 */

export type DrivePlanCode = "free" | "solo" | "duo" | "max" | "scale";
export type DriveBillingPeriod = "monthly" | "annual";
export type DriveProvider = "credits" | "stripe" | "apple" | "google";
export type DriveSubscriptionStatus = "active" | "past_due" | "canceled";
/**
 * What the account may actually store, as HCFS enforces it: `active`,
 * `no_free_tier` (a wallet-only account on a Free row: no free Drive), or the
 * row's own status. A string this build has not been taught is kept as is.
 */
export type DriveEntitlementState =
  | "active"
  | "no_free_tier"
  | "canceled"
  | "past_due"
  | "pending"
  | (string & {});
export type DriveManagedBy = "console" | "stripe" | "app_store" | "play_store";
/** How the credits that pay the plan get onto the account. */
export type DriveFunding = "credits" | "card";

export interface DriveSavedCard {
  id: string;
  brand: string;
  last4: string;
  /** MM/YY */
  exp: string;
}

export interface DriveCardInfo {
  saved: DriveSavedCard | null;
  next_charge: {
    date: string | null;
    credits: string;
    covered_by_balance: boolean;
    topup_planned: boolean;
  };
}

export interface DriveNotice {
  kind: "charged" | "failed" | "no_card" | string;
  text: string;
  at: string;
}

/** A card checkout in flight: pending -> paid (minting) -> fulfilled | failed. */
export type DriveCheckoutStatus = "pending" | "paid" | "fulfilled" | "failed";

export interface DriveCheckoutStart {
  intent_id: string;
  checkout_url: string;
  credits: string;
  amount_cents: number;
}

export interface DriveCheckoutIntent {
  intent_id: string;
  status: DriveCheckoutStatus;
  plan: string;
  billing_period: DriveBillingPeriod;
  credits: string;
  amount_cents: number;
  payment_status: string;
  minted: boolean;
  error: string | null;
  subscription: DriveSubscription | null;
}

export interface DrivePlan {
  code: DrivePlanCode;
  name: string;
  storage_bytes: number;
  price_credits_monthly: number;
  /** Effective per-month credits when billed annually, not the annual total. */
  price_credits_annual: number;
  is_free: boolean;
  /**
   * People one shared drive on this plan may hold, the owner not counted.
   * Added by the desktop's Rust (`with_included_people`) from the same
   * table the server enforces; absent on plans without sharing.
   */
  included_people?: number;
  /**
   * Only while Drive is billed by the backend, on a plan billed past its
   * storage (Max, Scale): bytes over `storage_bytes` cost this rate up to a
   * safety cap.
   */
  allows_overage?: boolean;
  overage_rate_credits_per_tib_month?: number;
  default_cap_bytes?: number;
}

/** A purchase or upgrade fee still being charged on a backend-billed plan. */
export interface DrivePendingPurchase {
  plan: DrivePlanCode | string;
  kind: "purchase" | "upgrade" | string;
}

/**
 * A wallet-only account's Drive, suspended because it holds no plan: its
 * files are deleted at `purge_after` unless it converts.
 */
export interface DriveSuspension {
  reason: "wallet_only_no_plan" | string;
  state: "suspended" | "purging" | string;
  suspended_at: string;
  purge_after: string;
  /** Empty while purging: there is no way out any more. */
  lift_by: Array<"link_email_or_social_login" | "buy_a_plan" | "add_credits" | string>;
}

/**
 * A free account over the free tier, moved automatically to the smallest
 * paid plan that fits: `scheduled` counts down to `upgrade_at`, `charging`
 * is the move being paid, `suspended` means the move could not be paid and
 * the Drive is read-only until `purge_after`.
 */
export interface DriveAutoUpgrade {
  state: "scheduled" | "charging" | "suspended" | string;
  plan: DrivePlanCode | string;
  plan_name: string;
  plan_storage_bytes: number;
  /** Decimal string; credits are USD. */
  price_credits_monthly: string;
  used_bytes: number;
  free_quota_bytes: number;
  notice_at: string | null;
  upgrade_at: string | null;
  /** Whether the balance covers the price; null when unknown. */
  balance_covers: boolean | null;
  suspended_at: string | null;
  purge_after: string | null;
  uploads_paused: boolean;
}

export interface DriveSubscription {
  active: boolean;
  plan?: DrivePlanCode | string;
  plan_name?: string;
  /** Total storage granted by the subscription. */
  storage_bytes?: number;
  provider?: DriveProvider;
  billing_period?: DriveBillingPeriod;
  status?: DriveSubscriptionStatus;
  /** Days since the epoch, not seconds. See `nextChargeDate`. */
  next_charge_unix_day?: number | null;
  subscription_id?: number | null;
  managed_by?: DriveManagedBy;
  funding?: DriveFunding;
  auto_topup?: boolean;
  /** Only on GET /subscription/, only for card-funded plans. */
  card?: DriveCardInfo | null;
  /** Last thing the renewal funding told the user; the banner for .local accounts. */
  notice?: DriveNotice | null;
  /** Wallet-only Drive suspension; also sent on `{ active: false }`. */
  suspension?: DriveSuspension | null;
  /** Free account over the free tier: the automatic move to a paid plan. */
  auto_upgrade?: DriveAutoUpgrade | null;
  // Backend-billed plans only (absent on chain-billed ones):
  billed_by?: "backend" | string;
  period_start?: string | null;
  /** When the paid period ends: renewal, scheduled change or cancellation. */
  period_end?: string | null;
  /** A downgrade scheduled for `period_end`. */
  pending_plan?: DrivePlanCode | string | null;
  cancel_at_period_end?: boolean;
  pending_purchase?: DrivePendingPurchase | null;
  // A backend plan billed past its quota:
  overage?: boolean;
  overage_rate_credits_per_tib_month?: number;
  storage_cap_bytes?: number;
  default_cap_bytes?: number;
  /** Stored bytes against the cap: 80 warns, 100 means uploads are paused. */
  cap_stage?: number;
  /** The entitlement HCFS enforces. Absent from older backends. */
  entitlement_state?: DriveEntitlementState;
  /** The storage limit HCFS enforces: 0 with `no_free_tier`. */
  effective_storage_bytes?: number;
  // The API may add fields without a console release.
  [key: string]: unknown;
}

/** Size order, so a plan change can be described as an upgrade or a downgrade. */
const PLAN_RANK: Record<DrivePlanCode, number> = {
  free: 0,
  solo: 1,
  duo: 2,
  max: 3,
  scale: 4,
};

export function planRank(code: string | undefined): number {
  return PLAN_RANK[code as DrivePlanCode] ?? -1;
}

/**
 * Upgrade or downgrade, decided by storage first. The rank table is only a
 * tie-breaker: a code the table does not know yet ranks below Free, and must
 * not turn the biggest plan into a "Downgrade".
 */
export function isUpgrade(from: DrivePlan | undefined, to: DrivePlan): boolean {
  if (!from) return true;
  if (to.storage_bytes !== from.storage_bytes) return to.storage_bytes > from.storage_bytes;
  return planRank(to.code) > planRank(from.code);
}

/**
 * Plans that may create shared drives: Plus, Max and Scale. Settled at
 * founder level (shared drives plan, 3.3). Joining one is open to every plan
 * including Free, because the owner pays for everything in the drive, so
 * this gate applies to creating and inviting only. The server enforces the
 * same rule; the console reads it to offer the upgrade before the refusal.
 */
export const SHARED_DRIVE_PLAN_CODES: ReadonlySet<DrivePlanCode> = new Set([
  "duo",
  "max",
  "scale",
]);

export function planAllowsSharedDrives(code: string | undefined): boolean {
  return SHARED_DRIVE_PLAN_CODES.has(code as DrivePlanCode);
}

/**
 * The plan the plans page marks "Most popular". A merchandising choice, not
 * a rule anything depends on.
 */
export const MOST_POPULAR_PLAN_CODE: DrivePlanCode = "duo";

/** The plan the plans grid marks "Popular". */
export function isMostPopularDrivePlan(plan: Pick<DrivePlan, "code">): boolean {
  return plan.code === MOST_POPULAR_PLAN_CODE;
}

/**
 * The name a plan card shows. The catalogue names the free tier "Free Drive
 * Plan" for standalone use, which on a page already about Drive plans read
 * "FREE DRIVE PLAN" beside "STARTER" and "PLUS". The words the page has
 * already said are dropped, as long as something is left. Drive web's rule.
 */
export function drivePlanLabel(plan: Pick<DrivePlan, "name">): string {
  const kept = plan.name
    .split(/\s+/)
    .filter((word) => word && !["drive", "plan"].includes(word.toLowerCase()));
  return kept.length ? kept.join(" ") : plan.name;
}

/** Plans that come with a shared team drive, for the plan card perk list. */
export function hasSharedTeamDrive(plan: DrivePlan): boolean {
  return planAllowsSharedDrives(plan.code);
}

/** The plan the user is on when they hold no subscription. */
export const DEFAULT_PLAN_CODE: DrivePlanCode = "free";

/**
 * What is actually charged on the first payment. The annual price is quoted
 * per month, so a year costs twelve of them.
 */
export function chargeAmount(
  plan: DrivePlan,
  period: DriveBillingPeriod
): number {
  if (plan.is_free) return 0;
  return period === "annual"
    ? Math.round(plan.price_credits_annual * 12 * 100) / 100
    : plan.price_credits_monthly;
}

/**
 * A plan's price, in the ONE unit plans are ever quoted in: dollars.
 *
 * The underlying field is `price_credits_*` because a credit is the rail
 * the chain settles in, and one credit is one dollar. That naming is what
 * made the app quote a single plan two ways — "$4 /Mo" on the card and "4
 * credits for the first month" in the dialog confirming it, from the same
 * number. A price is a price; the reader should not have to learn an
 * exchange rate to compare two screens.
 *
 * Credits stay visible exactly where they ARE the subject: the balance,
 * the top-up flow, and the credits payment rail — which says "1 credit =
 * $1" on the spot rather than assuming it is known.
 *
 * Every plan price renders through here so the two spellings cannot come
 * back. Pinned by `__tests__/planPricing.test.ts`.
 */
export function formatPlanPrice(
  plan: DrivePlan,
  period: DriveBillingPeriod = "monthly",
): string {
  if (plan.is_free) return "Free";
  return `$${chargeAmount(plan, period)}`;
}

/**
 * Plan sizes are exact powers of 1024 (10 GiB, 1 TiB, 3 TiB, 10 TiB) but the
 * plans are sold in the marketing units, so they are rendered as GB and TB.
 * `formatBinaryBytes` would print "10 GiB" on a card that the pricing page,
 * the mobile app and the plan name all call 10 GB.
 */
export function formatPlanStorage(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 GB";
  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  let value = bytes;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  return `${parseFloat(value.toFixed(2))} ${units[i]}`;
}

/** Where a subscription has to be managed, for the rails we cannot touch. */
const MANAGED_BY_LABEL: Record<DriveManagedBy, string> = {
  console: "Hippius Drive on the web",
  stripe: "your Stripe billing portal",
  app_store: "the App Store",
  play_store: "Google Play",
};

export function managedByLabel(sub: DriveSubscription | undefined): string {
  return MANAGED_BY_LABEL[sub?.managed_by as DriveManagedBy] ?? "another store";
}

/**
 * Whether the console is allowed to change this subscription at all. The API
 * refuses subscribe, change and cancel with a 409 for anything bought on
 * another rail, so the buttons are disabled rather than left to fail.
 */
export function isManagedByConsole(sub: DriveSubscription | undefined): boolean {
  if (!sub?.active) return true;
  const managedBy = sub.managed_by ?? "console";
  return managedBy === "console";
}

/** The plan code the user is effectively on, treating "no subscription" as free. */
export function currentPlanCode(sub: DriveSubscription | undefined): DrivePlanCode {
  if (!sub?.active) return DEFAULT_PLAN_CODE;
  const code = sub.plan as DrivePlanCode | undefined;
  // Own keys only: `"toString" in PLAN_RANK` is true, and a code like that
  // must read as Free, not as a plan.
  return code && Object.prototype.hasOwnProperty.call(PLAN_RANK, code)
    ? code
    : DEFAULT_PLAN_CODE;
}

/**
 * True when the account holds a paid Drive plan. Free is not a plan anyone
 * subscribed to, so it reads as "no plan" here. Defined through
 * `currentPlanCode`, so the two always agree.
 */
export function hasPaidPlan(
  sub: DriveSubscription | undefined,
): sub is DriveSubscription {
  return currentPlanCode(sub) !== DEFAULT_PLAN_CODE;
}

/**
 * The backend says this account has no free Drive although its row is on
 * Free (a wallet-only account). False whenever the field is absent.
 */
export function hasNoFreeTier(sub: DriveSubscription | undefined): boolean {
  return sub?.entitlement_state === "no_free_tier";
}

/**
 * `next_charge_unix_day` counts days since the epoch, so it is read in UTC.
 * Multiplying into a local date would land on the previous day for anyone
 * west of Greenwich.
 */
export function nextChargeDate(sub: DriveSubscription | undefined): Date | null {
  const day = sub?.next_charge_unix_day;
  if (typeof day !== "number" || day <= 0) return null;
  return new Date(day * 86_400_000);
}
