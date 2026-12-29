"use client";

import { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Provider as JotaiProvider } from "jotai";
import { useHydrateAtoms } from "jotai/react/utils";
import { MotionConfig } from "framer-motion";
import { queryClientAtom } from "jotai-tanstack-query";

import { PolkadotApiProvider } from "@/lib/polkadot-api-context";
import UpdateDialogWrapper from "@/app/components/updater/UpdateDialogWrapper";
import ReleaseChannelDialog from "@/app/components/updater/ReleaseChannelDialog";
import { appStore } from "@/lib/store/jotaiStore";

const queryClient = new QueryClient();

const HydrateAtoms: React.FC<{ children: ReactNode }> = ({ children }) => {
  useHydrateAtoms(new Map([[queryClientAtom, queryClient]]));
  return children;
};

const Providers: React.FC<{ children: ReactNode }> = ({ children }) => {
  return (
    // Reduce Motion in the system settings stops Framer Motion's slides and
    // moves too (the CSS rule in globals.css cannot reach them).
    <MotionConfig reducedMotion="user">
    <QueryClientProvider client={queryClient}>
      <JotaiProvider store={appStore}>
        <HydrateAtoms>
          <PolkadotApiProvider>
            {children}
            <UpdateDialogWrapper />
            <ReleaseChannelDialog />
          </PolkadotApiProvider>
        </HydrateAtoms>
      </JotaiProvider>
    </QueryClientProvider>
    </MotionConfig>
  );
};

export default Providers;
