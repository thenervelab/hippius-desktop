"use client";

import React from "react";

import { useStorageOverview } from "@/app/lib/hooks/api/useStorageOverview";
import DriveEmptyStatePlans from "@/components/page-sections/drive-plans/DriveEmptyStatePlans";

import { shouldShowFreshAccountPlans } from "./freshAccountPlansState";

/**
 * The plan catalogue, under the Drive page's empty state, for an account
 * that has neither a folder nor a plan.
 *
 * The storage plans Billing sells. Picking one opens it there, where the
 * payment happens.
 */
const FreshAccountPlans: React.FC<{
  hasFolders: boolean;
  isLoading: boolean;
}> = ({ hasFolders, isLoading }) => {
  const { data: overview, isLoading: overviewLoading } = useStorageOverview();

  const show = shouldShowFreshAccountPlans({
    hasFolders,
    source: overview?.source,
    isLoading: isLoading || overviewLoading,
  });
  if (!show) return null;

  return <DriveEmptyStatePlans />;
};

export default FreshAccountPlans;
