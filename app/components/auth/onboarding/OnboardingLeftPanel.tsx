"use client";

import React from "react";
import { Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import ShortcutKeys from "@/components/capture/ShortcutKeys";
import { cn } from "@/lib/utils";
import ProgressBar from "./ProgressBar";
import { OnboardingScreen, pillSlots } from "./onboardingData";
import type { OnboardingAccountFacts } from "./useOnboardingFacts";
import FirstFolderRow from "./FirstFolderRow";
import type { FirstFolderStep } from "./useFirstFolderStep";

interface OnboardingLeftPanelProps {
  screen: OnboardingScreen;
  facts: OnboardingAccountFacts;
  currentPanelIndex: number;
  totalScreens: number;
  isFirstPanel: boolean;
  handlePrevious: () => void;
  handleNext: () => void;
  /** The first folder, drawn on the screen whose extra is `firstFolder`. */
  firstFolder?: FirstFolderStep;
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
  firstFolder,
}: OnboardingLeftPanelProps) => {
  const slots = pillSlots(screen, facts);
  const FeatureIcon = screen.featureIcon;

  return (
    // No background or width here — the parent column in index.tsx owns those
    <div className="no-scrollbar flex-1 overflow-y-auto">
      <div className="flex min-h-full flex-col px-10 pb-10 pt-14 2xl:px-[66px]">
        {/* ── Top content ── */}
        <div className="flex flex-col gap-8">
          <div className="flex flex-col gap-3">
            {screen.badges.map((badge) => (
              <p
                key={badge.text}
                className="font-mono text-mono-label uppercase text-drive-accent-link"
              >
                {badge.text}
              </p>
            ))}
            <h1 className="text-title text-drive-text">{screen.heading}</h1>
            <p className="text-body-02 text-drive-text-muted">
              {facts.isAccessKeyAccount && screen.accessKeySubtitle
                ? screen.accessKeySubtitle
                : screen.subtitle}
            </p>
          </div>

          {/* The saved screenshot shortcut, drawn as the user's own keys */}
          {screen.extra === "captureShortcut" && facts.captureKeys.length > 0 && (
            <div className="flex items-center gap-3" data-testid="onboarding-shortcut">
              <ShortcutKeys keys={facts.captureKeys} size="md" />
              <span className="text-body-03 text-drive-text-muted">
                Screenshot shortcut
              </span>
            </div>
          )}

          {/* The first drive's folder, for an account with no drive yet */}
          {screen.extra === "firstFolder" && firstFolder && <FirstFolderRow step={firstFolder} />}

          {/* Recovery seed reminder: only an access-key account has a seed to keep */}
          {screen.extra === "accessKeySeedNote" && facts.isAccessKeyAccount && (
            <div
              role="note"
              className="flex gap-2.5 rounded-lg border border-drive-accent/25 bg-drive-accent/[0.08] px-3 py-2.5"
            >
              <Info className="mt-0.5 size-4 shrink-0 text-drive-accent-link" aria-hidden />
              <p className="text-body-03 text-drive-text">
                You signed in with an access key, so its 12 words are also your
                recovery seed. Keep a copy somewhere safe and offline.
              </p>
            </div>
          )}

          <div className="flex flex-col gap-3">
            <p className="flex items-center gap-2 text-body-03 text-drive-text">
              <FeatureIcon className="size-4 shrink-0 text-drive-icon" aria-hidden />
              {screen.featureLink}
            </p>

            {/* Feature cells: one row of equal cells, icon on top */}
            {slots.length > 0 && (
              <ul
                className={cn(
                  "grid divide-x divide-drive-border overflow-hidden rounded-lg border border-drive-border bg-drive-surface",
                  PILL_COLUMNS[slots.length] ?? "grid-cols-4",
                )}
              >
                {slots.map((slot) => {
                  if (slot.kind === "pending") {
                    return (
                      <li key={slot.key} aria-hidden className="flex flex-col gap-2 p-3">
                        <span className="size-4 animate-pulse rounded bg-drive-skeleton motion-reduce:animate-none" />
                        <span className="h-[18px] w-3/4 animate-pulse rounded bg-drive-skeleton motion-reduce:animate-none" />
                      </li>
                    );
                  }
                  const Icon = slot.pill.icon;
                  return (
                    <li key={slot.pill.text} className="flex min-w-0 flex-col gap-2 p-3">
                      <Icon className="size-4 text-drive-accent-link" aria-hidden />
                      <span className="text-body-04 text-drive-text">
                        {slot.pill.text}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>

        {/* Spacer pushes the navigation to the bottom */}
        <div className="min-h-8 flex-1" />

        {/* ── Bottom navigation: where you are, the one next step, a way back ── */}
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <p className="text-body-04 text-drive-text-muted">
              Step {currentPanelIndex + 1} of {totalScreens}
            </p>
            <ProgressBar
              totalSteps={totalScreens}
              currentStep={currentPanelIndex + 1}
            />
          </div>

          <div className="flex flex-col gap-2">
            <Button type="button" variant="primary" size="gate" onClick={handleNext}>
              {screen.nextLabel}
            </Button>

            <Button
              type="button"
              variant="ghost"
              size="gate"
              onClick={handlePrevious}
              // Skip lives top right on every step; the first step keeps the
              // row's height so Get started does not move.
              disabled={isFirstPanel}
              aria-hidden={isFirstPanel || undefined}
              tabIndex={isFirstPanel ? -1 : undefined}
              className={isFirstPanel ? "invisible" : undefined}
            >
              Back
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default OnboardingLeftPanel;
