"use client";

import { Suspense, useEffect, useRef } from "react";
import { Laptop, Link2, SunMoon } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import AppearanceSettings from "@/components/page-sections/settings/AppearanceSettings";
import CaptureSettings from "@/components/page-sections/settings/CaptureSettings";
import LinkExpirySetting from "@/components/page-sections/settings/LinkExpirySetting";
import ReleaseChannelSettings from "@/components/page-sections/settings/ReleaseChannelSettings";
import MultiFolderSyncManager from "@/components/page-sections/settings/MultiFolderSyncManager";
import DeviceNameSetting from "@/components/page-sections/settings/DeviceNameSetting";
import DevicesSettings from "@/components/page-sections/settings/devices/DevicesSettings";
import { DEVICES_TITLE } from "@/components/page-sections/settings/devices/deviceCopy";
import FinderExtensionSetting from "@/components/page-sections/settings/FinderExtensionSetting";
import SkipTrashSetting from "@/components/page-sections/settings/SkipTrashSetting";
import { isMacPlatform } from "@/app/lib/utils/isMacPlatform";
import RecoveryPhraseSettings from "@/components/page-sections/settings/RecoveryPhraseSettings";
import ApiTokenSection from "@/components/page-sections/settings/ApiTokenSection";
import VPNSettings from "@/components/page-sections/settings/VPNSettings";
import CustomizeRPC from "@/components/page-sections/settings/CustomizeRPC";
import NotificationSection from "@/components/page-sections/settings/NotificationSection";
import { SETTINGS_PAGE_CLASS, SettingGroup } from "@/components/page-sections/settings/SettingRow";
import { Button } from "@/components/ui/button";
import PageHeader from "@/components/ui/page-header";
import { VPN_FEATURE_ENABLED, API_TOKEN_FEATURE_ENABLED } from "@/app/lib/featureFlags";
import { CAPTURE_SETTINGS_SECTION, type SettingsSection } from "@/app/components/sidebar/settingsNavGating";
import { useSettingsSection } from "@/app/components/sidebar/useSettingsSection";

/**
 * Each section's heading, the same name as its sidebar entry. What a
 * setting does is said beside the setting.
 * Billing is not a section: it is its own page (`/billing`), and the layout
 * sends an old `?section=billing` there.
 */
const SECTION_META: Record<
  SettingsSection,
  {
    title: string;
    /** Opened externally through Tauri, never in the app webview. */
    learnMoreUrl?: string;
  }
> = {
  general: { title: "General" },
  notifications: { title: "Notifications" },
  sync: { title: "Synced folders" },
  [CAPTURE_SETTINGS_SECTION]: { title: "Screenshots & Recording" },
  security: { title: "Security" },
  devices: { title: DEVICES_TITLE },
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
  const { title, learnMoreUrl } = SECTION_META[section];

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
    <div ref={rootRef} className={SETTINGS_PAGE_CLASS}>
      <PageHeader
        hideStats
        title={title}
        className="!shadow-none"
        actions={
          learnMoreUrl && (
            <Button variant="link" size="compact" onClick={() => void openUrl(learnMoreUrl)}>
              Learn more
            </Button>
          )
        }
      />

      {/* On My Drive's edges: every section is made of the same panels. */}
      <div className="flex w-full min-w-0 flex-col gap-3.5 px-3">
        {/* The short everyday choices, the ones people look for first, all on
            the first screen: how the app looks, what Delete does, how long
            links last, Finder, and this computer's name. */}
        {section === "general" && (
          <>
            <SettingGroup label="Appearance" icon={<SunMoon aria-hidden strokeWidth={1.5} />}>
              <AppearanceSettings />
            </SettingGroup>
            <SettingGroup label="Files and links" icon={<Link2 aria-hidden strokeWidth={1.5} />}>
              <SkipTrashSetting />
              <LinkExpirySetting />
            </SettingGroup>
            <SettingGroup label="This computer" icon={<Laptop aria-hidden strokeWidth={1.5} />}>
              {/* Finder Sync exists only on macOS; the row also hides itself
                  when this build carries no extension (Rust answers
                  `unsupported`), so a dev binary shows nothing here. */}
              {isMacPlatform() && <FinderExtensionSetting />}
              <DeviceNameSetting />
            </SettingGroup>
          </>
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
