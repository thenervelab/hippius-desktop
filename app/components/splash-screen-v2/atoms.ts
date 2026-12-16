import { atom } from "jotai";
import { PHASE_CONTENT, UPDATE_CHECK_CEILING } from "./SplashContent";

export const phaseAtom = atom<string | null>(null);

// Track if we're in the update check phase (before main phases)
export const isUpdateCheckPhaseAtom = atom<boolean>(true);

/** How far the current phase is, 0 to 100. */
export const phaseInternalProgressAtom = atom<number>(0);

/** The bar: the update check up to its ceiling, then the main phases by weight. */
export const progressAtom = atom((get) => {
  const phase = get(phaseAtom);
  const isUpdateCheckPhase = get(isUpdateCheckPhaseAtom);
  const internal = get(phaseInternalProgressAtom);

  if (isUpdateCheckPhase) {
    return (internal / 100) * UPDATE_CHECK_CEILING;
  }

  // The main phases occupy the remaining span above the ceiling.
  const mainSpan = 100 - UPDATE_CHECK_CEILING;

  if (!phase) {
    return UPDATE_CHECK_CEILING;
  }

  const phaseKeys = Object.keys(PHASE_CONTENT);
  const currentPhaseIndex = phaseKeys.findIndex((p) => p === phase);

  if (currentPhaseIndex === -1) {
    return UPDATE_CHECK_CEILING;
  }

  // Calculate base progress (0-100 across the main phases only) from all
  // PREVIOUS completed phases.
  let baseProgress = 0;
  for (let i = 0; i < currentPhaseIndex; i++) {
    const phaseKey = phaseKeys[i];
    baseProgress += PHASE_CONTENT[phaseKey].weight;
  }

  // Add progress within current phase, scaled by the phase's weight.
  const currentPhaseKey = phaseKeys[currentPhaseIndex];
  const currentPhaseWeight = PHASE_CONTENT[currentPhaseKey].weight;
  const phaseProgress = (internal / 100) * currentPhaseWeight;

  // Map the main-phase 0-100 range onto [UPDATE_CHECK_CEILING, 100] so the bar
  // resumes from the ceiling instead of snapping back toward 0.
  const scaledBase = UPDATE_CHECK_CEILING + (baseProgress / 100) * mainSpan;
  const scaledTotal =
    UPDATE_CHECK_CEILING + ((baseProgress + phaseProgress) / 100) * mainSpan;

  // Never exceed 100% or go below the scaled base progress.
  return Math.max(scaledBase, Math.min(scaledTotal, 99.9));
});
