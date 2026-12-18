/**
 * What each plan includes, for its card: the plan below it as a label
 * ("Everything in Free, plus:"), then only what this plan adds, never more
 * than three lines. Drive web's list (`lib/plans/plan-features.ts`), so a
 * card says the same thing in both apps.
 *
 * Every line is something the server enforces per plan. The people a
 * shared drive holds come from Rust (`included_people`, the table the
 * server enforces), never a copy here.
 */

import { drivePlanLabel, planAllowsSharedDrives, planRank, type DrivePlan, type DrivePlanCode } from "@/lib/types/drive-plans";

/** The plan each one builds on. */
const BUILDS_ON: Partial<Record<DrivePlanCode, DrivePlanCode>> = {
  solo: "free",
  duo: "solo",
  max: "duo",
  scale: "max",
};

/** Names to fall back on when the plan below is not in the list at hand. */
const FALLBACK_NAME: Record<DrivePlanCode, string> = {
  free: "Free",
  solo: "Starter",
  duo: "Plus",
  max: "Max",
  scale: "Scale",
};

export const FREE_FEATURES = [
  "Encrypted storage and share links",
  "25 screen recordings, up to 5 minutes each",
] as const;

/** What the first paid plan adds over Free; every paid plan has these. */
export const PAID_FEATURES = [
  "Link insights and comments",
  "NDA, email check and watermarks",
  "Recordings with no time limit",
] as const;

const MAX_ITEMS = 3;

export interface PlanFeatureList {
  /** "Everything in Free, plus:", or null on Free. */
  base: string | null;
  items: string[];
}

/** "Shared drives for up to 3 people", or null on a plan that cannot share. */
export function sharedDrivePerk(plan: Pick<DrivePlan, "code" | "included_people">): string | null {
  if (!planAllowsSharedDrives(plan.code)) return null;
  const people = plan.included_people;
  if (!people || people <= 0) return "Shared drives";
  return `Shared drives for up to ${people} ${people === 1 ? "person" : "people"}`;
}

export function planFeatures(plan: DrivePlan, plans?: readonly DrivePlan[]): PlanFeatureList {
  const code = plan.code;
  if (planRank(code) < 0) return { base: null, items: [] };
  if (code === "free") return { base: null, items: [...FREE_FEATURES] };

  const items: string[] = [];
  if (code === "solo") items.push(...PAID_FEATURES);
  const sharing = sharedDrivePerk(plan);
  if (sharing) items.push(sharing);
  if (code === "duo") items.push("Invite people and set roles");
  if (plan.allows_overage && items.length < MAX_ITEMS) items.push("Extra storage billed as you use it");

  const below = BUILDS_ON[code];
  const belowPlan = below ? plans?.find((p) => p.code === below) : undefined;
  const base = below ? `Everything in ${belowPlan ? drivePlanLabel(belowPlan) : FALLBACK_NAME[below]}, plus:` : null;
  return { base, items };
}
