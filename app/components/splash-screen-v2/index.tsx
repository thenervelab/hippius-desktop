"use client";
import { useEffect, useState } from "react";
import { useAtom, useAtomValue, useSetAtom, useStore } from "jotai";
import {
  phaseAtom,
  isUpdateCheckPhaseAtom,
  phaseInternalProgressAtom,
} from "./atoms";
import {
  updateCheckCompleteAtom,
  updateDialogOpenAtom,
  updateStore,
} from "@/app/components/updater/updateStore";
import { cn } from "@/app/lib/utils";
import { PHASE_CONTENT, UPDATE_CHECK_MIN_DURATION } from "./SplashContent";
import LoadingScreen from "./LoadingScreen";
import PixelateTransition from "./PixelateTransition";
import GrainTexture from "./GrainTexture";
import PageLoader from "@/app/components/PageLoader";
import { APP_GROUND_TEXT_CLASS } from "@/app/components/shell/appGround";
import { TITLEBAR_BAND_H_44 } from "@/app/lib/utils/platformChrome";
import { shouldResetSplashForUpdateDialog } from "./splashReset";

// Intro PixelateTransition timing (seconds). The setup progress bar holds at
// 0% until the opening dissolve completes so the percentage never moves while
// the intro is still playing; these are the single source of truth for both
// the <PixelateTransition> props and that hold.
const INTRO_DELAY_S = 0.05;
const INTRO_DURATION_S = 0.5;
const INTRO_TOTAL_MS = (INTRO_DELAY_S + INTRO_DURATION_S) * 1000;

/** The bar fills in this many steps in every phase. */
const PROGRESS_STEPS = 25;
/** How long one step of a main phase takes, so a phase lasts about 0.7 s. */
const PHASE_STEP_MS = 24;
/**
 * The splash stops waiting for the update check after this, so a slow
 * connection does not hold the app back. An update found later opens its
 * dialog over the app.
 */
const UPDATE_CHECK_CAP_MS = 3000;
/** And for an open update dialog, in case its state is stuck, after this. */
const UPDATE_DIALOG_CAP_MS = 60_000;
/** How long the page loader covers the app while it settles. */
const HANDOFF_MS = 800;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// Derive a square pixel grid from the viewport width so cells stay roughly
// uniform across window sizes.
function getGridSize() {
  return Math.max(
    7,
    Math.floor(
      (typeof window !== "undefined" ? window.innerWidth : 1024) / 100,
    ),
  );
}

/**
 * Covers the app while it starts, for under three seconds when the update
 * check answers quickly: the check, one short phase, then a loader under which
 * the app mounts and settles.
 */
export default function SplashWrapper({ children }: { children: React.ReactNode }) {
  const store = useStore();
  const [phase, setPhase] = useAtom(phaseAtom);
  const setIsUpdateCheckPhase = useSetAtom(isUpdateCheckPhaseAtom);
  const setPhaseInternalProgress = useSetAtom(phaseInternalProgressAtom);
  const [isReady, setIsReady] = useState(false);
  // The app mounts under the loader first, so its route and sign-in guards
  // settle without showing a second loader after the splash.
  const [outroDone, setOutroDone] = useState(false);

  // Pixel grid dimension for the intro transition; recomputed on resize.
  const [gridSize, setGridSize] = useState(() => getGridSize());
  useEffect(() => {
    const onResize = () => setGridSize(getGridSize());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // An update dialog over the running splash takes it back to its
  // update-check beat. Never once the app is shown (see splashReset.ts).
  const updateDialogOpen = useAtomValue(updateDialogOpenAtom, { store: updateStore });
  useEffect(() => {
    if (
      shouldResetSplashForUpdateDialog({
        updateDialogOpen,
        hasActivePhase: Boolean(phase),
        splashFullyComplete: isReady,
      })
    ) {
      setPhase(null);
      setIsUpdateCheckPhase(true);
      setPhaseInternalProgress(0);
    }
  }, [updateDialogOpen, phase, isReady, setPhase, setIsUpdateCheckPhase, setPhaseInternalProgress]);

  useEffect(() => {
    // Every step asks this after it has waited, so nothing is set after the
    // splash has gone.
    let cancelled = false;

    const dialogIsOpen = () => updateStore.get(updateDialogOpenAtom);
    const until = async (done: () => boolean, capMs: number) => {
      const start = Date.now();
      while (!cancelled && !done() && Date.now() - start < capMs) await wait(50);
    };
    /** Fill the phase's own progress from 0 to 100. */
    const fill = async (stepMs: number) => {
      for (let step = 1; step <= PROGRESS_STEPS; step++) {
        await wait(stepMs);
        if (cancelled) return;
        setPhaseInternalProgress((step / PROGRESS_STEPS) * 100);
      }
    };

    const run = async () => {
      setIsUpdateCheckPhase(true);
      setPhase("checking_updates");
      setPhaseInternalProgress(0);
      const updateChecked = until(
        () => store.get(updateCheckCompleteAtom) || dialogIsOpen(),
        UPDATE_CHECK_CAP_MS,
      );
      // The bar waits for the opening dissolve, then fills for the rest of the
      // beat, however fast the check answers.
      await wait(INTRO_TOTAL_MS);
      if (cancelled) return;
      const fillMs = Math.max(0, UPDATE_CHECK_MIN_DURATION - INTRO_TOTAL_MS);
      await Promise.all([updateChecked, fill(fillMs / PROGRESS_STEPS)]);

      // The person decides about the update first.
      await until(() => !dialogIsOpen(), UPDATE_DIALOG_CAP_MS);
      if (cancelled) return;
      setIsUpdateCheckPhase(false);

      for (const name of Object.keys(PHASE_CONTENT)) {
        setPhase(name);
        setPhaseInternalProgress(0);
        await fill(PHASE_STEP_MS);
        if (cancelled) return;
      }
      setIsReady(true);
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [store, setPhase, setIsUpdateCheckPhase, setPhaseInternalProgress]);

  // The loader fades in over 0.5 s; the hand-off lasts a little longer, so it
  // is seen before the page.
  useEffect(() => {
    if (!isReady) return;
    const timeout = setTimeout(() => setOutroDone(true), HANDOFF_MS);
    return () => clearTimeout(timeout);
  }, [isReady]);

  return (
    <>
      {isReady && (
        <div
          aria-hidden={!outroDone}
          className={cn(!outroDone && "invisible pointer-events-none")}
        >
          {children}
        </div>
      )}
      {!outroDone && (
        <div
          className={cn(
            // The overlay stays blue throughout the handoff; the PageLoader
            // layer below carries its own opaque app-background and fades in
            // on top, so blue+hippo dissolve into the app's ground+lock as a
            // single cross-fade instead of a hard cut. The loader card is the
            // same blue (LoadingScreen).
            "fixed inset-0 z-40 flex flex-col items-center justify-center w-full h-full overflow-hidden bg-drive-accent",
            isReady && "pointer-events-none",
          )}
        >
          {/* It covers the whole window, so it brings its own strip to drag by. */}
          <div
            data-tauri-drag-region
            className={cn("absolute inset-x-0 top-0 z-10", TITLEBAR_BAND_H_44)}
          />
          {/* Splash layer (blue card + hippo). Fades out on the handoff so the
              lock underneath it is revealed gradually. */}
          <div
            className={cn(
              "absolute inset-0 flex flex-col items-center justify-center transition-opacity duration-500 ease-out",
              isReady && "opacity-0",
            )}
          >
            <GrainTexture />
            <PixelateTransition
              key="intro"
              // Opens on the app's own colour in either theme (the dissolve
              // paints with currentColor), so the window goes ground, blue,
              // ground rather than through black in light mode.
              color="currentColor"
              className={APP_GROUND_TEXT_CLASS}
              gridSize={gridSize}
              duration={INTRO_DURATION_S}
              delay={INTRO_DELAY_S}
              from="random"
            />
            <LoadingScreen />
          </div>

          {/* Lock layer (PageLoader). Mounted only on handoff and faded in over
              the blue so the decrypting-lock animation arrives smoothly rather
              than snapping in. */}
          {isReady && (
            <div className="absolute inset-0 opacity-0 animate-fade-in-0.5">
              <PageLoader ringFill="once" />
            </div>
          )}
        </div>
      )}
    </>
  );
}
