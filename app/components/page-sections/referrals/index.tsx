"use client";

import React, { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";

import DashboardTitleWrapper from "@/components/dashboard-title-wrapper";
import PageHeader from "@/components/page-sections/home/PageHeader";
import { Button } from "@/components/ui/button";
import InfoTooltip from "@/components/ui/info-tooltip";
import ComingSoon from "@/components/ui/ComingSoon";
import { REFERRALS_COMING_SOON } from "@/app/lib/featureFlags";
import {
  Clock,
  Link as LinkIcon,
  MousePointerClick,
  ReferralGrip,
  Tickets,
} from "@/components/ui/icons";
import { cn } from "@/lib/utils";

import ReferralLinkHeader from "./ReferralLinkHeader";
import ReferralStatCard from "./ReferralStatCard";
import ReferralLinksTable from "./ReferralLinksTable";
import ReferralHistoryTable from "./ReferralHistoryTable";

import { useReferralLinks } from "@/lib/hooks/api/useReferralLinks";
import { useUserReferrals } from "@/lib/hooks/api/useUserReferrals";
import { useWalletAuth } from "@/lib/wallet-auth-context";
import { REFERRAL_CODE_CONFIG } from "@/lib/config";
import { invoke } from "@tauri-apps/api/core";
import { errorMessage } from "@/lib/utils/errorUtils";

/* Referrals dashboard: stat cards, then the links and the history, in the
 * Drive web card look. */

/**
 * When `true`, the entire referrals page renders behind a blurred
 * "Coming Soon" overlay — the sidebar link still routes here, the
 * page still mounts (so the FE doesn't have to invalidate route
 * navigation), but the content is visibly gated. The flag lives in the
 * shared featureFlags module (imported above) so release gating is
 * edited in one place.
 */

/* Seed values used to fill the sparkline buckets on each stat card —
 * same constants web uses so the two clients render an identical demo
 * chart while the live referral-analytics API is still under
 * development. */
const PLACEHOLDER_CHART = [
  2, 5, 3, 8, 4, 6, 1, 9, 3, 7, 2, 10, 5, 8, 3, 6, 4, 7, 2, 11, 5, 8, 4, 6,
  3, 9, 7, 12, 5, 8,
];

/* The two table sections share one card: a header row with the title and its
 * controls, then the table. */
const SECTION_SHELL_CLASS =
  "mt-4 flex w-full flex-col overflow-hidden rounded-lg border border-drive-border bg-drive-surface shadow-bevel";

const SECTION_HEADER_CLASS =
  "flex min-h-[46px] w-full items-center justify-between gap-2 px-4 py-2";

const SECTION_BODY_CLASS =
  "flex w-full flex-1 flex-col overflow-hidden border-t border-drive-border";

const SECTION_HEADER_LABEL_CLASS = "text-body-03 text-drive-text-menu";

/* ── Main page ─────────────────────────────────────────────────── */

const Referrals: React.FC = () => {
  const { links, loading: linksLoading, reload: reloadLinks } =
    useReferralLinks();
  const {
    data: referralData,
    isPending: referralsPending,
    refetch: refetchReferrals,
  } = useUserReferrals();

  const { polkadotAddress } = useWalletAuth();
  const [generating, setGenerating] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  /* Build the canonical referral URL: prefer useReferralLinks data,
   * fall back to useUserReferrals' code list. */
  const referralUrl = useMemo(() => {
    if (links.length > 0) {
      return `${REFERRAL_CODE_CONFIG.link}${links[links.length - 1].code}`;
    }
    if (
      referralData?.referralCodes &&
      referralData.referralCodes.length > 0
    ) {
      const lastCode =
        referralData.referralCodes[referralData.referralCodes.length - 1];
      return `${REFERRAL_CODE_CONFIG.link}${lastCode}`;
    }
    return null;
  }, [links, referralData?.referralCodes]);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.all([reloadLinks?.(), refetchReferrals()]);
    } finally {
      setRefreshing(false);
    }
  }, [reloadLinks, refetchReferrals]);

  const handleGenerateReferral = useCallback(async () => {
    if (!polkadotAddress) {
      toast.error("Please log in to generate a referral link.");
      return;
    }
    setGenerating(true);
    try {
      // Goes through Rust IPC (audit M-17) instead of a renderer fetch, so the
      // referral action crosses the same boundary as every other domain call.
      // Rust checks `accountId` against the session and sends that account's
      // token, so a referral is only ever generated for the signed-in account.
      await invoke("generate_referral_link", { accountId: polkadotAddress });
      toast.success("Referral Code Generated Successfully!");
      reloadLinks?.();
      refetchReferrals();
    } catch (err) {
      console.error("Generate referral failed:", err);
      toast.error(errorMessage(err));
    } finally {
      setGenerating(false);
    }
  }, [polkadotAddress, reloadLinks, refetchReferrals]);

  const totalReferrals = referralData?.totalReferrals ?? 0;
  const totalCredits = links.reduce(
    (sum, { reward }) => sum + Number(reward),
    0,
  );
  const isLoading = linksLoading || referralsPending || refreshing;

  /* Portal targets for each table's MiniPaginationControl — injected
   * into the section header by the child via createPortal. */
  const [linksControlsContainer, setLinksControlsContainer] =
    useState<HTMLDivElement | null>(null);
  const [historyControlsContainer, setHistoryControlsContainer] =
    useState<HTMLDivElement | null>(null);

  return (
    <DashboardTitleWrapper mainText="Referrals" info={null}>
      {/* `relative` so the absolute-positioned coming-soon overlay
       *  hangs off this container instead of the dashboard chrome
       *  around it. The page itself stays interactive (no
       *  `pointer-events-none` on the wrapper) — the dot grid + corner
       *  badge communicate "not ready" visually without disabling
       *  every cell. */}
      <div className="relative flex flex-col px-3 pb-10">
        {REFERRALS_COMING_SOON && (
          <ComingSoon
            variant="white"
            overlay
            blurIntensity="extraLight"
            position="top-right"
            size="small"
          />
        )}
        <PageHeader
          title="Referrals"
          subtitle="Earn 5% of every purchase your referrals make, for life."
          showTopUpCredits={false}
          rightSlot={
            <ReferralLinkHeader
              referralUrl={referralUrl}
              onRefresh={handleRefresh}
              isRefreshing={refreshing}
            />
          }
          infoButton={
            <InfoTooltip
              ariaLabel="Referrals information"
              contentClassName="max-w-[280px]"
            >
              Credits are paid automatically on every purchase made through
              your referral link.
            </InfoTooltip>
          }
        />

        {/* Top 3-card stat grid */}
        <div className="mt-4 grid grid-cols-1 gap-3 @md:grid-cols-2 @3xl:grid-cols-3">
          <ReferralStatCard
            icon={<ReferralGrip />}
            label="Total Referrals"
            value={totalReferrals}
            unit="Referrals"
            chartData={PLACEHOLDER_CHART}
            isLoading={isLoading}
          />
          <ReferralStatCard
            icon={<MousePointerClick />}
            label="Total Usage"
            value={referralData?.referralHistory?.length ?? 0}
            unit=""
            chartData={PLACEHOLDER_CHART.map((v) => v * 2)}
            isLoading={isLoading}
          />
          <ReferralStatCard
            icon={<Tickets />}
            label="Total hAlpha Earned"
            value={totalCredits}
            unit="hAlpha"
            chartData={PLACEHOLDER_CHART.map((v) => v * 3)}
            isLoading={isLoading}
          />
        </div>

        {/* Referral links section */}
        <div className={SECTION_SHELL_CLASS}>
          <div className={SECTION_HEADER_CLASS}>
            <div className="flex items-center gap-1 min-w-0">
              <LinkIcon className="size-4 shrink-0 text-drive-accent" />
              <p className={cn(SECTION_HEADER_LABEL_CLASS, "truncate")}>
                Referral links
              </p>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <div
                ref={setLinksControlsContainer}
                className="flex flex-wrap items-center gap-3 overflow-x-auto empty:hidden"
              />
              <Button
                variant="primary"
                size="compact"
                loading={generating}
                onClick={handleGenerateReferral}
              >
                + Generate
              </Button>
            </div>
          </div>
          <div className={SECTION_BODY_CLASS}>
            <ReferralLinksTable
              headerPortalTarget={linksControlsContainer}
              onGenerate={handleGenerateReferral}
              isGenerating={generating}
              isRefreshing={refreshing}
            />
          </div>
        </div>

        {/* Referral history section */}
        <div className={SECTION_SHELL_CLASS}>
          <div className={SECTION_HEADER_CLASS}>
            <div className="flex items-center gap-1 min-w-0">
              <Clock className="size-4 shrink-0 text-drive-accent" />
              <p className={cn(SECTION_HEADER_LABEL_CLASS, "truncate")}>
                Referral history
              </p>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <div
                ref={setHistoryControlsContainer}
                className="flex flex-wrap items-center gap-3 overflow-x-auto empty:hidden"
              />
            </div>
          </div>
          <div className={SECTION_BODY_CLASS}>
            <ReferralHistoryTable
              headerPortalTarget={historyControlsContainer}
              isRefreshing={refreshing}
            />
          </div>
        </div>
      </div>
    </DashboardTitleWrapper>
  );
};

export default Referrals;
