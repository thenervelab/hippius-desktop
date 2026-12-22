"use client";

import React from "react";

import DashboardTitleWrapper from "@/components/dashboard-title-wrapper";
import { PAGE_INFO } from "@/components/dashboard-title-wrapper/pageInfo";
import BillingSections from "./BillingSections";

/** The page's name, in the top bar, as in the sidebar. */
export const BILLING_PAGE_TITLE = "Plans & Billing";

/**
 * Plans & Billing (`/billing`): a page of its own under the main sidebar,
 * as in the console, rather than a section inside Settings. Every money
 * prompt in the app lands here through `BILLING_ROUTE`.
 */
export default function Billing() {
  return (
    <DashboardTitleWrapper mainText={BILLING_PAGE_TITLE} info={PAGE_INFO.billing}>
      <div className="flex flex-col px-4 pb-6">
        <h1 className="sr-only">{BILLING_PAGE_TITLE}</h1>
        <BillingSections />
      </div>
    </DashboardTitleWrapper>
  );
}
