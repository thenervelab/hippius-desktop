"use client";

import React, { Suspense } from "react";

import PlanRenewalNotice from "@/components/ui/plan-chip/PlanRenewalNotice";
import BalanceCard from "./BalanceCard";
import PaymentGuide from "./PaymentGuide";
import BillingDetails from "./BillingDetails";
import Invoices from "./Invoices";
import PaymentsCard from "./PaymentsCard";
import UsageCard from "./UsageCard";
import DrivePlansSection from "@/components/page-sections/drive-plans/DrivePlansSection";

/**
 * Everything on the Storage & Plan page except the page chrome, which
 * (`DashboardTitleWrapper`) stays with the route in `./index.tsx`.
 *
 * Laid out as Drive web's Storage & Plan (`DriveBilling.tsx`): what the
 * account must act on, then how full the plan is beside the balance, then
 * the plans, then the payments. The plans here are the Drive plans, not
 * the credit-reload packages.
 */
export default function BillingSections() {
  return (
    <div className="@container flex flex-col gap-4">
      {/* Above the cards, because topping up the balance is the fix. Renders
          nothing unless the balance will not cover the next renewal. */}
      <PlanRenewalNotice />

      {/* Suspense because the section reads search params. */}
      <Suspense fallback={null}>
        <DrivePlansSection
          titleInfo={<PaymentGuide />}
          summary={
            // Two thirds and one third, as on Drive web; stacked until the
            // page is wide enough for the balance to keep 300px.
            <div className="grid grid-cols-1 gap-4 @3xl:grid-cols-[minmax(0,2fr)_minmax(300px,1fr)]">
              <UsageCard />
              <BalanceCard />
            </div>
          }
        />
      </Suspense>

      {/* History, then what Drive web's card also holds: the invoices and
          what they carry. */}
      <PaymentsCard
        extraTabs={[
          { value: "invoices", label: "Invoices", note: "Invoices are also emailed to you", body: <Invoices /> },
          { value: "details", label: "Billing details", note: "Shown on your invoices", body: <BillingDetails /> },
        ]}
      />
    </div>
  );
}
