"use client";

import React, { ReactNode, Suspense } from "react";
import { LucideLoader2 } from "lucide-react";
import { cn } from "@/app/lib/utils";
import { TITLEBAR_BAND_H_44 } from "@/app/lib/utils/platformChrome";
import LeftCarouselPanel from "./LeftCarouselPanel";

interface AuthLayoutProps {
  children: ReactNode;
  isVerify?: boolean;
  hideHeader?: boolean;
}

const AuthLayout = ({ children }: AuthLayoutProps) => {
  return (
    <main className="no-scrollbar relative flex h-full w-full items-stretch overflow-y-auto p-1">
      <div className="h-full w-[42%] shrink-0 grow-0">
        <LeftCarouselPanel />
      </div>

      <div className="relative flex h-full w-[58%] shrink-0 grow-0 items-center justify-center px-8">
        {/* Mirror the left panel's AuthTitleBar drag region so the window is
            draggable from the right half's title-bar strip too. Kept to the
            title band (above the vertically-centered card) so it never blocks
            the sign-in buttons. */}
        <div
          data-tauri-drag-region
          className={cn("absolute inset-x-0 top-0 z-0", TITLEBAR_BAND_H_44)}
        />
        <Suspense
          fallback={
            <div className="flex h-full w-full grow animate-fade-in-0.5 items-center justify-center opacity-0">
              <LucideLoader2 className="animate-spin text-drive-accent" />
            </div>
          }
        >
          {children}
        </Suspense>
      </div>
    </main>
  );
};
export default AuthLayout;
