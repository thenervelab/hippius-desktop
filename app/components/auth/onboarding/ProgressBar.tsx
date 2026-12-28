import React from "react";
import { cn } from "@/lib/utils";

interface ProgressBarProps {
  totalSteps: number;
  currentStep: number; // 1-based
}

const ProgressBar: React.FC<ProgressBarProps> = ({ totalSteps, currentStep }) => {
  return (
    // The "Step 2 of 5" line beside it says the same in words.
    <div aria-hidden className="flex gap-1.5">
      {Array.from({ length: totalSteps }).map((_, idx) => (
        <div
          key={idx}
          className={cn(
            "h-1 flex-1 rounded-full transition-colors duration-500",
            idx < currentStep ? "bg-drive-accent" : "bg-drive-border",
          )}
        />
      ))}
    </div>
  );
};

export default ProgressBar;
