"use client";

import type { FC } from "react";
import { useRouter } from "next/navigation";

import useDrivePlans from "@/lib/hooks/api/useDrivePlans";
import { useDriveSubscription } from "@/lib/hooks/api/useDriveSubscription";
import { currentPlanCode } from "@/lib/types/drive-plans";
import { cn } from "@/lib/utils";

import DrivePlansGrid from "./DrivePlansGrid";
import { useStorageOverview } from "@/lib/hooks/api/useStorageOverview";
import { BILLING_ROUTE } from "@/app/lib/routes";
import { isFreeTierEntitled, offeredPlans } from "./planVisibility";

/**
 * The storage plans, offered under an empty Drive.
 *
 * Shown only to someone with neither files nor a plan: with nothing in the
 * drive there is nothing else on the page, and picking a plan is the most
 * useful next step. Each card sends the user to Billing with the
 * plan preselected, so the confirm and processing flow lives in one place.
 */
const DriveEmptyStatePlans: FC<{ className?: string }> = ({ className }) => {
  const router = useRouter();
  const { data: plans } = useDrivePlans();
  const { data: subscription } = useDriveSubscription();
  // An access-key account is not entitled to the free tier, so it is
  // neither "on" the free plan nor able to fall back to it.
  const { data: overview } = useStorageOverview();
  const entitled = isFreeTierEntitled(overview?.freeTierEntitled);

  // Wait for both reads: a flash of plans at a subscriber is worse than a
  // short delay for a new account.
  if (!plans || plans.length === 0 || subscription === undefined) return null;
  if (subscription.active) return null;

  return (
    <section className={cn("flex flex-col gap-3", className)}>
      <div className="flex flex-col gap-0.5">
        <h2 className="text-body-02 text-drive-text">
          Pick a storage plan
        </h2>
        <p className="text-body-04 text-drive-text-muted">
          {entitled
            ? "You are on the Free plan. Pick a larger one for more encrypted storage, and change or cancel it at any time."
            : "You do not have a storage plan yet. Pick one to start uploading encrypted files, and change or cancel it at any time."}
        </p>
      </div>
      <DrivePlansGrid
        plans={offeredPlans(plans, overview?.freeTierEntitled) ?? plans}
        currentCode={currentPlanCode(subscription)}
        actionFor={(plan) => (plan.is_free ? "none" : "subscribe")}
        onAction={(plan) => router.push(`${BILLING_ROUTE}?plan=${plan.code}`)}
      />
    </section>
  );
};

export default DriveEmptyStatePlans;
