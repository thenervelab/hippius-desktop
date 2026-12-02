"use client";

import React from "react";
import { ArrowRight, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import ShortcutKeys from "@/components/capture/ShortcutKeys";
import { cn } from "@/lib/utils";
import ProgressBar from "./ProgressBar";
import { OnboardingScreen, pillSlots } from "./onboardingData";
import type { OnboardingAccountFacts } from "./useOnboardingFacts";

interface OnboardingLeftPanelProps {
  screen: OnboardingScreen;
  facts: OnboardingAccountFacts;
  currentPanelIndex: number;
  totalScreens: number;
  isFirstPanel: boolean;
  handlePrevious: () => void;
  handleNext: () => void;
  handleOnBoardingDone: () => void;
}

/** grid-cols-N for the pill row: one row of equal cells, whatever the count. */
const PILL_COLUMNS: Record<number, string> = {
  1: "grid-cols-1",
  2: "grid-cols-2",
  3: "grid-cols-3",
  4: "grid-cols-4",
};

const OnboardingLeftPanel = ({
  screen,
  facts,
  currentPanelIndex,
  totalScreens,
  isFirstPanel,
  handlePrevious,
  handleNext,
  handleOnBoardingDone,
}: OnboardingLeftPanelProps) => {
  const slots = pillSlots(screen, facts);
  const FeatureIcon = screen.featureIcon;

  return (
    // No background or width here — the parent column in index.tsx owns those
    <div className="flex-1 overflow-y-auto no-scrollbar">
      <div className="flex flex-col h-full px-20 pt-14 pb-20 min-h-0">
        {/* ── Top content ── */}
        <div className="flex flex-col gap-8">
          {/* Badges */}
          <div className="flex items-center gap-2 flex-wrap">
            {screen.badges.map((badge) => (
              <span
                key={badge.text}
                className="inline-flex items-center rounded-[40px] px-[7px] py-[3px] text-[10px] font-medium leading-[12.4px] bg-primary-50 text-grey-primary-bg"
              >
                {badge.text}
              </span>
            ))}
          </div>

          {/* Heading + subtitle */}
          <div className="flex flex-col gap-1">
            <h1
              className="text-[28px] leading-[36px] font-medium text-grey-10 dark:text-grey-primary-bg"
              style={{ letterSpacing: "-0.84px" }}
            >
              {screen.heading}
            </h1>
            <p
              className="text-[16px] leading-[22px] font-medium text-grey-50 dark:text-[#B6B6B6]"
              style={{ letterSpacing: "-0.32px" }}
            >
              {screen.subtitle}
            </p>
          </div>

          {/* Progress bar */}
          <ProgressBar
            totalSteps={totalScreens}
            currentStep={currentPanelIndex + 1}
          />

          {/* Feature line */}
          <p
            className="flex items-center gap-2 text-[16px] leading-[20px] font-medium text-primary-50 dark:text-[#618CE8]"
            style={{ letterSpacing: "-0.32px" }}
          >
            <FeatureIcon className="size-4 shrink-0" aria-hidden />
            {screen.featureLink}
          </p>

          {/* The saved screenshot shortcut, drawn as the user's own keys */}
          {screen.extra === "captureShortcut" && facts.captureKeys.length > 0 && (
            <div className="flex items-center gap-3" data-testid="onboarding-shortcut">
              <ShortcutKeys keys={facts.captureKeys} size="md" />
              <span className="text-[13px] leading-[16px] font-medium text-grey-50 dark:text-grey-dark-700">
                Screenshot shortcut
              </span>
            </div>
          )}

          {/* Recovery seed reminder: only an access-key account has a seed to keep */}
          {screen.extra === "accessKeySeedNote" && facts.isAccessKeyAccount && (
            <div
              role="note"
              className="flex gap-3 rounded-[8px] border px-4 py-3
                         border-primary-50/25 bg-primary-50/[0.06] text-grey-10
                         dark:border-[#618CE8]/30 dark:bg-[#618CE8]/[0.08] dark:text-[#EBEBEB]"
            >
              <Info className="size-4 mt-[2px] shrink-0 text-primary-50 dark:text-[#618CE8]" aria-hidden />
              <p className="text-[14px] leading-[20px] font-medium">
                You signed in with an access key, so its 12 words are also your
                recovery seed. Keep a copy somewhere safe and offline.
              </p>
            </div>
          )}

          {/* Feature cells: one row of equal cells, icon on top */}
          {slots.length > 0 && (
            <ul
              className={cn(
                "grid overflow-hidden rounded-[8px] border border-grey-80 bg-white",
                "divide-x divide-grey-80 dark:divide-[#313131]",
                "dark:bg-white/[0.03] dark:border-[#313131]",
                PILL_COLUMNS[slots.length] ?? "grid-cols-4",
              )}
            >
              {slots.map((slot) => {
                if (slot.kind === "pending") {
                  return (
                    <li key={slot.key} aria-hidden className="flex flex-col gap-2 px-4 py-4">
                      <span className="size-4 rounded bg-grey-80 dark:bg-[#313131] animate-pulse motion-reduce:animate-none" />
                      <span className="h-[18px] w-3/4 rounded bg-grey-80 dark:bg-[#313131] animate-pulse motion-reduce:animate-none" />
                    </li>
                  );
                }
                const Icon = slot.pill.icon;
                return (
                  <li key={slot.pill.text} className="flex flex-col gap-2 px-4 py-4">
                    <Icon className="size-4 text-primary-50 dark:text-[#618CE8]" aria-hidden />
                    <span className="text-[14px] leading-[18px] font-medium text-grey-10 dark:text-[#EBEBEB]">
                      {slot.pill.text}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Spacer pushes buttons to bottom */}
        <div className="flex-1 min-h-8" />

        {/* ── Bottom navigation ── */}
        <div className="flex flex-col gap-[18px]">
          <Button
            variant="primary"
            onClick={handleNext}
            className="w-full h-[52px] rounded-[6px] text-[18px] font-normal"
            style={{ letterSpacing: "-0.36px" }}
          >
            {screen.nextLabel}
            <ArrowRight className="size-4 ml-2" />
          </Button>

          {isFirstPanel ? (
            <Button
              variant="defaultStable"
              onClick={handleOnBoardingDone}
              className="w-full h-[52px] rounded-[6px] text-[18px] font-normal
                         border border-grey-80
                         dark:bg-white/[0.03] dark:hover:bg-[#0000000F]
                         dark:border-[#313131] dark:text-[#EBEBEB]"
              style={{ letterSpacing: "-0.36px" }}
            >
              Skip
            </Button>
          ) : (
            <Button
              variant="defaultStable"
              onClick={handlePrevious}
              className="w-full h-[52px] rounded-[6px] text-[18px] font-normal
                         border border-grey-80
                         dark:bg-white/[0.03] dark:hover:bg-[#0000000F]
                         dark:border-[#313131] dark:text-[#EBEBEB]"
              style={{ letterSpacing: "-0.36px" }}
            >
              Back
            </Button>
          )}
        </div>
      </div>
    </div>
  );
};

export default OnboardingLeftPanel;
