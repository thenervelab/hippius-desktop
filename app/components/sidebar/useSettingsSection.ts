"use client";

import { useSearchParams } from "next/navigation";
import { API_TOKEN_FEATURE_ENABLED, VPN_FEATURE_ENABLED } from "@/app/lib/featureFlags";
import { useCaptureAvailability } from "@/app/lib/capture/useCaptureAvailability";
import { resolveSettingsSection, type SettingsSection } from "./settingsNavGating";

/**
 * The Settings section the address asks for, after the old names and the
 * feature gates. One hook for the page and its sidebar, so the entry that
 * is marked is always the section that is drawn.
 *
 * Capture needs the flag AND Rust's answer for this computer. While Rust
 * has not answered, the section is kept rather than reset: it is restored
 * from the query string at launch, before the answer. Once Rust says no, it
 * falls back like any gated one.
 */
export function useSettingsSection(): SettingsSection {
  const searchParams = useSearchParams();
  const captureEnabled = useCaptureAvailability() !== "unavailable";
  return resolveSettingsSection(searchParams.get("section"), {
    vpnEnabled: VPN_FEATURE_ENABLED,
    apiTokenEnabled: API_TOKEN_FEATURE_ENABLED,
    captureEnabled,
  });
}
