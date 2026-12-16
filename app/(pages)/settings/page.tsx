"use client";

import { Suspense, useEffect, useRef } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import AppearanceSettings from "@/components/page-sections/settings/AppearanceSettings";
import CaptureSettings from "@/components/page-sections/settings/CaptureSettings";
import LinkExpirySetting from "@/components/page-sections/settings/LinkExpirySetting";
import ReleaseChannelSettings from "@/components/page-sections/settings/ReleaseChannelSettings";
import MultiFolderSyncManager from "@/components/page-sections/settings/MultiFolderSyncManager";
import DeviceNameSetting from "@/components/page-sections/settings/DeviceNameSetting";
import DevicesSettings from "@/components/page-sections/settings/devices/DevicesSettings";
import { DEVICES_DESCRIPTION, DEVICES_TITLE } from "@/components/page-sections/settings/devices/deviceCopy";
import FinderExtensionSetting from "@/components/page-sections/settings/FinderExtensionSetting";
import SkipTrashSetting from "@/components/page-sections/settings/SkipTrashSetting";
import { isMacPlatform } from "@/app/lib/utils/isMacPlatform";
import RecoveryPhraseSettings from "@/components/page-sections/settings/RecoveryPhraseSettings";
import ApiTokenSection from "@/components/page-sections/settings/ApiTokenSection";
import VPNSettings from "@/components/page-sections/settings/VPNSettings";
import CustomizeRPC from "@/components/page-sections/settings/CustomizeRPC";
import NotificationSection from "@/components/page-sections/settings/NotificationSection";
import { SettingGroup } from "@/components/page-sections/settings/SettingRow";
import { Button } from "@/components/ui/button";
import { VPN_FEATURE_ENABLED, API_TOKEN_FEATURE_ENABLED } from "@/app/lib/featureFlags";
import { CAPTURE_SETTINGS_SECTION, type SettingsSection } from "@/app/components/sidebar/settingsNavGating";
import { useSettingsSection } from "@/app/components/sidebar/useSettingsSection";
import { cn } from "@/lib/utils";

/**
 * Each section's heading, the same name as its sidebar entry, with at most
 * one short line under it. What a setting does is said beside the setting.
 * Billing is not a section: it is its own page (`/billing`), and the layout
 * sends an old `?section=billing` there.
 */
const SECTION_META: Record<
  SettingsSection,
  {
    title: string;
    description?: string;
    /** Opened externally through Tauri, never in the app webview. */
    learnMoreUrl?: string;
  }
> = {
  general: { title: "General" },
  notifications: { title: "Notifications" },
  sync: { title: "Synced folders" },
  [CAPTURE_SETTINGS_SECTION]: { title: "Screenshots & Recording" },
  security: { title: "Security" },
  devices: { title: DEVICES_TITLE, description: DEVICES_DESCRIPTION },
  updates: { title: "Updates" },
  network: { title: "Network" },
  "api-key": {
    title: "API Token",
    learnMoreUrl: "https://docs.hippius.com/use/desktop/settings#api-token",
  },
  vpn: {
    title: "VPN",
    learnMoreUrl: "https://docs.hippius.com/use/desktop/settings#vpn-settings",
  },
};

function SettingsContent() {
  // Resolved against the old names and the feature gates, not just read: the
  // section comes from the query string, so a hidden sidebar entry does not
  // make it unreachable. See `resolveSettingsSection`.
  const section = useSettingsSection();
  const { title, description, learnMoreUrl } = SECTION_META[section];

  // The page scrolls in the shell, which keeps its place between sections:
  // picking one from halfway down a long one opened it halfway down.
  const rootRef = useRef<HTMLDivElement>(null);
  const shownSection = useRef(section);
  useEffect(() => {
    if (shownSection.current === section) return;
    shownSection.current = section;
    rootRef.current?.scrollIntoView?.({ block: "start" });
  }, [section]);

  return (
    <div ref={rootRef} className="flex w-full min-w-0 flex-col pb-8">
      <header className="flex flex-col gap-0.5 p-4">
        <h1 className="text-title text-drive-text">{title}</h1>
        {description && <p className="text-body-03 text-drive-text-muted">{description}</p>}
        {learnMoreUrl && (
          <Button
            variant="link"
            size="compact"
            className="self-start"
            onClick={() => void openUrl(learnMoreUrl)}
          >
            Learn more
          </Button>
        )}
      </header>

      {/* Every section but Synced folders is made of `SettingGroup`s, which
          run their rules across the page and bring their own padding. */}
      <div className={cn("flex w-full min-w-0 flex-col", section === "sync" && "gap-4 px-4")}>
        {/* The short everyday choices, the ones people look for first, all on
            the first screen: how the app looks, what Delete does, how long
            links last, Finder, and this computer's name. One plain row each:
            a row that is not there yet, or never, leaves no gap. */}
        {section === "general" && (
          <SettingGroup label="General" hideLabel>
            <AppearanceSettings />
            <SkipTrashSetting />
            <LinkExpirySetting />
            {/* Finder Sync exists only on macOS; the row also hides itself
                when this build carries no extension (Rust answers
                `unsupported`), so a dev binary shows nothing here. */}
            {isMacPlatform() && <FinderExtensionSetting />}
            <DeviceNameSetting />
          </SettingGroup>
        )}

        {section === "notifications" && <NotificationSection />}

        {section === "sync" && <MultiFolderSyncManager />}

        {/* Reached only where capture works (`useSettingsSection`); the rows
            hide themselves until Rust has said so. */}
        {section === CAPTURE_SETTINGS_SECTION && <CaptureSettings />}

        {section === "security" && <RecoveryPhraseSettings />}

        {section === "devices" && <DevicesSettings />}

        {section === "updates" && <ReleaseChannelSettings />}

        {section === "network" && <CustomizeRPC />}

        {/* API Token and VPN are hidden behind their release gates (code
            kept). Gated at the render too, not just in the nav: a hidden
            link is not a gate. See featureFlags.ts. */}
        {API_TOKEN_FEATURE_ENABLED && section === "api-key" && <ApiTokenSection />}

        {VPN_FEATURE_ENABLED && section === "vpn" && <VPNSettings />}
      </div>
    </div>
  );
}

export default function SettingsPage() {
  return (
    <Suspense>
      <SettingsContent />
    </Suspense>
  );
}
