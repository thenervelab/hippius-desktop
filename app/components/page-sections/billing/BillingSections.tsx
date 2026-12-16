"use client";

import React, { Suspense } from "react";

import PlanRenewalNotice from "@/components/ui/plan-chip/PlanRenewalNotice";
import CreditsWidget from "./CreditsWidget";
import NextChargeCard from "./NextChargeCard";
import PaymentGuide from "./PaymentGuide";
import UsageCard from "./UsageCard";
import DrivePlansSection from "@/components/page-sections/drive-plans/DrivePlansSection";
import DriveSubscriptionHistory from "@/components/page-sections/drive-plans/DriveSubscriptionHistory";

/**
 * Everything on the Storage & Plan page except the page chrome, which
 * (`DashboardTitleWrapper`) stays with the route in `./index.tsx`.
 *
 * The plans here are the Drive plans, not the credit-reload packages, and
 * the history is the Drive plan's own, so it lists the charges for the plans
 * directly above it.
 */
export default function BillingSections() {
  return (
    <div className="@container mt-2 flex flex-col gap-4">
      {/* Above the cards, because topping up the balance is the fix. Renders
          nothing unless the balance will not cover the next renewal. */}
      <PlanRenewalNotice />

      {/* How full the plan is, then what the account has and what is
          leaving it. */}
      <div className="grid grid-cols-1 gap-4 @3xl:grid-cols-2">
        <UsageCard className="@3xl:col-span-2" />
        <CreditsWidget />
        <NextChargeCard />
      </div>

      {/* Suspense because the section reads search params. */}
      <Suspense fallback={null}>
        <DrivePlansSection titleInfo={<PaymentGuide />} />
      </Suspense>

      <DriveSubscriptionHistory />
    </div>
  );
}
