import { Icons } from "@/components/ui";
import { ReactNode } from "react";

export type AppSetupPhaseContent = {
  icon: ReactNode;
  status: string;
  subStatus: string;
  /** Its share of the bar; the main phases' shares add up to 100. */
  weight: number;
};

// Long enough to read "Checking for updates" when the check answers at once.
export const UPDATE_CHECK_MIN_DURATION = 3500;

// The update-check beat fills the progress bar from 0% up to this ceiling
// (instead of sitting frozen at 0%) over UPDATE_CHECK_MIN_DURATION, then the
// main phases continue from here to 100%.
export const UPDATE_CHECK_CEILING = 20;

// Update check is shown from 0% up to UPDATE_CHECK_CEILING before the main
// phases kick in. It blocks until `updateCheckCompleteAtom` flips, so it has
// no weight in the main phased progress math (its slice is carved out
// separately in `progressAtom`).
export const UPDATE_CHECK_CONTENT: AppSetupPhaseContent = {
  icon: (
    <Icons.CentralizedDataBase className="h-[min(140px,20vh)] w-[min(230px,32vh)]" />
  ),
  status: "Checking for updates",
  subStatus: "Looking for a newer version...",
  weight: 0,
};

// The main phases only show progress: nothing waits for them, and Rust is not
// asked anything. Their length is set in `index.tsx`.
export const PHASE_CONTENT: Record<string, AppSetupPhaseContent> = {
  checking_tools: {
    icon: (
      <Icons.CheckingIPFS className="h-[min(140px,20vh)] w-[min(230px,32vh)]" />
    ),
    status: "Getting ready",
    subStatus: "Preparing your drive...",
    weight: 50,
  },
  finish_splash: {
    icon: (
      <Icons.SyncData className="h-[min(170px,24vh)] w-[min(194px,27vh)]" />
    ),
    status: "Opening Hippius Drive",
    subStatus: "Almost there...",
    weight: 50,
  },
};
