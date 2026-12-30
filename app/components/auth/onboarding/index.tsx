"use client";

import React, { useState, useRef } from "react";
import { AnimatePresence, motion, type Transition } from "framer-motion";
import { ONBOARDING_SCREENS, visibleScreens } from "./onboardingData";
import { useOnboardingFacts } from "./useOnboardingFacts";
import { useFirstFolderStep } from "./useFirstFolderStep";
import { setOnboardingDone } from "@/app/lib/helpers/onboardingDb";
import AuthTitleBar from "@/components/auth/AuthTitleBar";
import { AUTH_BACKDROP_CLASS } from "@/components/auth/authBackdrop";
import { Button } from "@/components/ui/button";
import { TITLEBAR_BAND_H_44 } from "@/app/lib/utils/platformChrome";
import { cn } from "@/app/lib/utils";
import OnboardingLeftPanel from "./OnboardingLeftPanel";
import OnboardingRightPanel from "./OnboardingRightPanel";

// Slide variants — direction: +1 = forward (next), -1 = backward (previous)
const slideVariants = {
  enter: (dir: number) => ({
    x: dir >= 0 ? 48 : -48,
    opacity: 0,
  }),
  center: {
    x: 0,
    opacity: 1,
  },
  exit: (dir: number) => ({
    x: dir >= 0 ? -48 : 48,
    opacity: 0,
  }),
};

const slideTransition: Transition = {
  duration: 0.28,
  ease: [0.4, 0, 0.2, 1],
};

const fadeVariants = {
  enter: { opacity: 0 },
  center: { opacity: 1 },
  exit: { opacity: 0 },
};

const fadeTransition: Transition = { duration: 0.3, ease: "easeInOut" };

const Onboarding: React.FC<{
  setOnboardingCompleted: (completed: boolean) => void;
}> = ({ setOnboardingCompleted }) => {
  const [panelIndex, setCurrentPanelIndex] = useState(0);
  const directionRef = useRef(1); // tracks last navigation direction for animation
  const facts = useOnboardingFacts();
  const firstFolder = useFirstFolderStep();
  const screens = visibleScreens(ONBOARDING_SCREENS, facts);
  // Rust's capture answer can only shorten the list; keep the index on it.
  const currentPanelIndex = Math.min(panelIndex, screens.length - 1);

  const isFirstPanel = currentPanelIndex === 0;
  const isLastPanel = currentPanelIndex === screens.length - 1;
  const currentScreen = screens[currentPanelIndex];

  const handlePrevious = () => {
    if (currentPanelIndex > 0) {
      directionRef.current = -1;
      setCurrentPanelIndex(currentPanelIndex - 1);
    }
  };

  const handleNext = async () => {
    // Leaving the Sync step keeps the first folder's answer; a folder Rust
    // refuses keeps the step on screen with the reason.
    if (currentScreen.extra === "firstFolder" && !(await firstFolder.commit())) return;
    if (!isLastPanel) {
      directionRef.current = 1;
      setCurrentPanelIndex(currentPanelIndex + 1);
    } else {
      await handleOnBoardingDone();
    }
  };

  const handleOnBoardingDone = async () => {
    await setOnboardingDone(true);
    setOnboardingCompleted(true);
  };

  return (
    // The sign-in screen's backdrop, so the tour opens on the same ground.
    <div className={cn("fixed inset-0", AUTH_BACKDROP_CLASS)}>

      {/* Left panel has 4px inset on all sides; right panel is flush on right + bottom */}
      <main className="no-scrollbar relative flex h-full w-full items-stretch overflow-y-auto pl-1 pt-1">

        {/* ── Left column — rounded to match LeftCarouselPanel ── */}
        <div className="mb-1 flex w-[42%] shrink-0 flex-col overflow-hidden rounded-panel bg-drive-overlay">

          {/* Titlebar stays fixed — only the content below it animates */}
          <div className="relative shrink-0">
            <AuthTitleBar />

            {(
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={handleOnBoardingDone}
                className="absolute right-3 top-1/2 z-20 -translate-y-1/2"
              >
                Skip
              </Button>
            )}
          </div>

          {/* Animated slide content */}
          <div className="flex-1 min-h-0 overflow-hidden relative">
            <AnimatePresence custom={directionRef.current} mode="wait">
              <motion.div
                key={currentScreen.id}
                custom={directionRef.current}
                variants={slideVariants}
                initial="enter"
                animate="center"
                exit="exit"
                transition={slideTransition}
                className="absolute inset-0 flex flex-col"
              >
                <OnboardingLeftPanel
                  screen={currentScreen}
                  facts={facts}
                  currentPanelIndex={currentPanelIndex}
                  totalScreens={screens.length}
                  isFirstPanel={isFirstPanel}
                  handlePrevious={handlePrevious}
                  handleNext={handleNext}
                  firstFolder={firstFolder}
                />
              </motion.div>
            </AnimatePresence>
          </div>
        </div>

        {/* ── Right panel — crossfades between slides ── */}
        <div className="flex-1 relative">
          {/* The window drags by this strip too, like the title band beside it. */}
          <div
            data-tauri-drag-region
            className={cn("absolute inset-x-0 top-0 z-10", TITLEBAR_BAND_H_44)}
          />
          <AnimatePresence mode="wait">
            <motion.div
              key={`preview-${currentScreen.id}`}
              variants={fadeVariants}
              initial="enter"
              animate="center"
              exit="exit"
              transition={fadeTransition}
              className="absolute inset-0"
            >
              <OnboardingRightPanel screen={currentScreen} />
            </motion.div>
          </AnimatePresence>
        </div>

      </main>
    </div>
  );
};

export default Onboarding;
