"use client";

import { createContext, useContext, useEffect, useRef, type MutableRefObject } from "react";

/**
 * A step back inside a dialog. `closing` is an attempt to close the dialog
 * (its close button, a click outside); otherwise it is Escape. Answers whether
 * the step was taken, so the dialog stays open.
 */
export type StepBack = (closing: boolean) => boolean;

/** The steps open in a dialog now, the innermost last. */
export type StepsBack = MutableRefObject<StepBack[]>;

/**
 * A dialog with levels in it (the Share link dialog) hands this to what it
 * draws, so Escape leaves one level at a time and nothing typed is dropped
 * without a question.
 */
export const StepsBackContext = createContext<StepsBack | null>(null);

/** Takes part in the dialog's steps while `active`. */
export function useStepBack(active: boolean, step: StepBack): void {
  const steps = useContext(StepsBackContext);
  const latest = useRef(step);
  latest.current = step;
  useEffect(() => {
    if (!active || !steps) return;
    const mine: StepBack = (closing) => latest.current(closing);
    steps.current.push(mine);
    return () => {
      steps.current = steps.current.filter((other) => other !== mine);
    };
  }, [active, steps]);
}

/** For the dialog: takes the innermost step there is. */
export function takeStepBack(steps: StepsBack, closing: boolean): boolean {
  return [...steps.current].reverse().some((step) => step(closing));
}
