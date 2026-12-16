/**
 * NoEntriesBackgroundContainer Component
 *
 * The frame for empty / "no entries" states: the layered card shell on the
 * page's own muted background. No guide lines, corner marks or hatched
 * texture around it, as in the Drive web app.
 */

import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

interface NoEntriesBackgroundContainerProps {
  children: ReactNode;
  className?: string;
  contentClassName?: string;
  fillHeight?: boolean;
}

export function NoEntriesBackgroundContainer({
  children,
  className,
  contentClassName,
  fillHeight = false,
}: NoEntriesBackgroundContainerProps) {
  return (
    <div
      className={cn(
        "relative w-full max-w-[700px]",
        fillHeight && "flex flex-col",
        className,
      )}
    >
      <div
        className={cn(
          "relative isolate overflow-visible",
          fillHeight && "flex-1 flex flex-col",
        )}
      >
        {/* Content */}
        <div
          className={cn(
            "relative z-[20]  px-4 py-5 md:px-[40px] md:py-[33px]",
            fillHeight && "flex-1 flex flex-col",
            contentClassName,
          )}
        >
          {/* Layered card shell matching Figma */}
          <div
            className={cn(
              "md:bg-[#f6f6f6]  md:p-3 md:rounded-[35px] md:dark:bg-[#161616]",
              fillHeight && "flex-1 flex flex-col",
            )}
          >
            <div
              className={cn(
                "bg-[#dedede] p-[10px] rounded-[18px] md:rounded-[23px] dark:bg-[#1e1e1e]",
                fillHeight && "flex-1 flex flex-col",
              )}
            >
              <div
                className={cn(
                  "bg-white p-[5px] md:p-[6px] rounded-[14px] md:rounded-[16px] shadow-[-3px_8px_19px_0px_rgba(0,0,0,0.18)] dark:bg-[#161616] dark:shadow-[-3px_8px_19px_0px_rgba(0,0,0,0.4)]",
                  fillHeight && "flex-1 flex flex-col",
                )}
              >
                <div
                  className={cn(
                    "w-full  border border-[#ebebeb] rounded-[12px] shadow-[0_0_0_1px_rgba(51,51,51,0.04),0_16px_8px_-8px_rgba(51,51,51,0.01),0_12px_6px_-6px_rgba(51,51,51,0.02),0_5px_5px_-2.5px_rgba(51,51,51,0.08),0_1px_3px_-1.5px_rgba(51,51,51,0.16),0_-0.5px_0.5px_0_rgba(51,51,51,0.08)_inset] overflow-hidden  dark:border-[#313131] dark:shadow-[-27px_203px_57px_0px_rgba(0,0,0,0.01),-17px_130px_53px_0px_rgba(0,0,0,0.05),-10px_73px_44px_0px_rgba(0,0,0,0.18),-4px_33px_33px_0px_rgba(0,0,0,0.31),-1px_8px_18px_0px_rgba(0,0,0,0.36)]",
                    fillHeight && "flex-1 flex flex-col justify-between",
                  )}
                >
                  {children}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
