"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import {
  STORAGE_OVERVIEW_QUERY_KEY,
  type StorageOverview,
} from "@/app/lib/hooks/api/useStorageOverview";
import { SCREEN_CAPTURE_ENABLED } from "@/app/lib/featureFlags";
import { getCaptureShortcut, getCaptureSupport } from "@/app/lib/tauri/capture";
import { acceleratorKeys, isMacPlatform } from "@/app/lib/capture/shortcutLabel";
import type { OnboardingFacts } from "./onboardingData";

export interface OnboardingAccountFacts extends OnboardingFacts {
  /** The saved screenshot shortcut as keycaps; empty when off or not set by Hippius. */
  captureKeys: string[];
  /** Signed in with an access key (the 12 words), so there is a seed to back up. */
  isAccessKeyAccount: boolean;
}

/**
 * What the tour shows that depends on this account and computer. Every
 * answer comes from Rust; this hook only asks.
 *
 * The tour renders in place of the app, above `LocalWalletProvider`, so it
 * cannot use `useStorageOverview` (whose `useInvokeQuery` needs that
 * provider). It asks the same command under the same query key instead,
 * which also leaves the Overview's storage card warm for after the tour.
 * Capture is asked directly for the same reason: `CaptureHost`, which fills
 * the capture atoms, is not mounted until the tour is done.
 */
export function useOnboardingFacts(): OnboardingAccountFacts {
  const { polkadotAddress, authType } = useWalletAuth();
  const [captureSupported, setCaptureSupported] = useState<boolean | null>(
    SCREEN_CAPTURE_ENABLED ? null : false,
  );
  const [captureKeys, setCaptureKeys] = useState<string[]>([]);

  useEffect(() => {
    if (!SCREEN_CAPTURE_ENABLED) return;
    let live = true;
    getCaptureSupport()
      .then(async (support) => {
        if (!live) return;
        setCaptureSupported(support.supported);
        // Keycaps only where Hippius registers the keys itself; where the
        // desktop binds them (Wayland) the desktop may have chosen others.
        if (!support.supported || !support.shortcut.supported || support.shortcut.via !== "plugin") return;
        const setting = await getCaptureShortcut();
        if (live && setting.accelerator) {
          setCaptureKeys(acceleratorKeys(setting.accelerator, isMacPlatform()));
        }
      })
      .catch(() => {
        // A failed ask reads as unsupported, as `useCaptureAvailability` does.
        if (live) setCaptureSupported(false);
      });
    return () => {
      live = false;
    };
  }, []);

  const overview = useQuery<StorageOverview, Error>({
    queryKey: [STORAGE_OVERVIEW_QUERY_KEY, polkadotAddress],
    queryFn: () => invoke<StorageOverview>("get_storage_overview", { accountId: polkadotAddress }),
    enabled: !!polkadotAddress,
    retry: false,
    refetchOnWindowFocus: false,
  });

  const storageSource = overview.data
    ? overview.data.source
    : overview.isError || !polkadotAddress
      ? null
      : undefined;

  return {
    captureSupported,
    captureKeys,
    storageSource,
    isAccessKeyAccount: authType === "mnemonic",
  };
}
