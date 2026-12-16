"use client";

import React from "react";

import DashboardTitleWrapper from "@/components/dashboard-title-wrapper";
import BillingSections from "./BillingSections";
import PageHeader from "@/components/page-sections/home/PageHeader";
import InfoTooltip from "@/components/ui/info-tooltip";

export const BILLING_DOCS_URL = "https://docs.hippius.com/use/desktop/billing";

/** The page's name, in the top bar and the heading, as in the sidebar. */
export const BILLING_PAGE_TITLE = "Storage & Plan";

export const BILLING_PAGE_SUBTITLE =
  "Your plan, your account balance, and what you have been charged.";

/**
 * Storage & Plan (`/billing`): a page of its own under the main sidebar,
 * as in the console, rather than a section inside Settings. Every money
 * prompt in the app lands here through `BILLING_ROUTE`.
 */
export default function Billing() {
  return (
    <DashboardTitleWrapper mainText={BILLING_PAGE_TITLE}>
      <div className="flex flex-col px-3 pb-10">
        <PageHeader
          title={BILLING_PAGE_TITLE}
          subtitle={BILLING_PAGE_SUBTITLE}
          // No plan card: the balance and next charge cards directly below
          // already state the plan, the balance and the way to change it,
          // as on Overview. No top-up button either: this is where you act.
          showPlanCard={false}
          showTopUpCredits={false}
          infoButton={
            <InfoTooltip
              ariaLabel="Storage and plan information"
              learnMoreUrl={BILLING_DOCS_URL}
              contentClassName="max-w-[320px]"
            >
              <span className="mb-1 block text-drive-text">
                Two ways to pay for a plan
              </span>
              <span className="mb-1 block">
                <span className="text-drive-text">Card:</span> pick a plan,
                choose Card, and Stripe opens in your browser. Your card then
                funds each renewal.
              </span>
              <span className="block">
                <span className="text-drive-text">Account Balance:</span> top
                up your balance first, then pick a plan and pay from it.
                Renewals come out of your balance, so keep it topped up.
              </span>
            </InfoTooltip>
          }
        />

        <BillingSections />
      </div>
    </DashboardTitleWrapper>
  );
}
