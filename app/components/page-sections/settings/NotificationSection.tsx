"use client";

import { useMemo } from "react";
import { useAtomValue, useSetAtom } from "jotai";
import { AppWindow, Mail } from "lucide-react";
import { toast } from "sonner";

import ToggleSwitch from "@/components/ui/ToggleSwitch";
import { useNotificationPreferences } from "@/app/lib/hooks/useNotificationPreferences";
import { notificationCategoryLabel } from "@/app/lib/helpers/notificationCategories";
import { shareNotificationsEnabledAtom } from "@/app/lib/global-atoms/sharesAtoms";
import {
  refreshEnabledTypesAtom,
  refreshNotificationsAtom,
} from "@/components/page-sections/notifications/notificationStore";
import useNotificationSettings, {
  type NotificationSettings as EmailSettings,
} from "@/lib/hooks/api/useNotificationSettings";
import { useWalletAuth } from "@/lib/wallet-auth-context";
import { SettingGroup, SettingLoadError, SettingNote, SettingRow, SettingRowsSkeleton, turnOnFirst } from "./SettingRow";
import ShareLinkEmailsSetting from "./ShareLinkEmailsSetting";
import { useInstantSave } from "./useInstantSave";

/**
 * What each kind of notification is about, in a few words. Rust's own line
 * (the fallback) starts every row with "Notifications for", which the
 * heading above already says.
 */
const PREFERENCE_LINES: Record<string, string> = {
  credits: "Low balance warnings and completed top ups.",
  files: "Finished syncs and failures.",
  chat: "New messages and mentions in team chat.",
  link_activity: "New views on your shared links.",
};

const EMAIL_ITEMS: { key: keyof EmailSettings; label: string }[] = [
  { key: "low_credit_alerts", label: "Low account balance alerts" },
  { key: "zero_balance_alerts", label: "Zero balance alerts" },
  { key: "marketing_emails", label: "Marketing emails & newsletter" },
];

const saveFailed = () => toast.error("Couldn't save that. Try again.");

/** In the app and by email. Every switch saves as it changes. */
export default function NotificationSection() {
  const shareEmails = useAtomValue(shareNotificationsEnabledAtom);
  return (
    <>
      <InAppGroup />
      <EmailGroup />
      {shareEmails && <ShareLinkEmailsSetting />}
    </>
  );
}

/** Which kinds of notification this computer shows. */
function InAppGroup() {
  const { preferences, loading, loadPreferences, savePreferences } = useNotificationPreferences();
  const refreshEnabledTypes = useSetAtom(refreshEnabledTypesAtom);
  const refreshNotifications = useSetAtom(refreshNotificationsAtom);

  const saved = useMemo(
    () => (preferences.length > 0 ? Object.fromEntries(preferences.map((p) => [p.id, p.enabled])) : null),
    [preferences],
  );
  const { shown, change } = useInstantSave<Record<string, boolean>>(
    saved,
    async (next) => {
      if (!(await savePreferences(next))) throw new Error("not saved");
      // The bell and the Notifications page list only the kinds that are on.
      void Promise.resolve(refreshEnabledTypes()).then(() => refreshNotifications()).catch(() => undefined);
    },
    saveFailed,
  );

  return (
    <SettingGroup label="In the app" icon={<AppWindow />}>
      {shown ? (
        preferences.map((item) => {
          const title = notificationCategoryLabel(item.label);
          return (
            <SettingRow
              key={item.id}
              settingId={`notify-${item.id}`}
              title={title}
              description={PREFERENCE_LINES[item.id] ?? item.description}
              control={
                <ToggleSwitch
                  ariaLabel={`${title} notifications`}
                  checked={shown[item.id] ?? false}
                  onChange={(checked) => change({ [item.id]: checked })}
                />
              }
            />
          );
        })
      ) : loading ? (
        <SettingRowsSkeleton rows={4} label="Loading notification settings" />
      ) : (
        <SettingLoadError onRetry={() => void loadPreferences()}>
          Couldn&apos;t load your notification settings.
        </SettingLoadError>
      )}
    </SettingGroup>
  );
}

/** The account's emails: one switch for all of them, then one for each. */
function EmailGroup() {
  const { oauthSession } = useWalletAuth();
  const { settings, error, refetch, updateSettings } = useNotificationSettings();
  // Only what was read can be written back: until then there is nothing to
  // change, so a save can never switch off emails it did not know about.
  const { shown, change } = useInstantSave<EmailSettings>(
    settings ?? null,
    async (next) => {
      await updateSettings(next);
    },
    saveFailed,
  );

  const requiresOAuthLogin = oauthSession?.provider === "mnemonic" || !oauthSession?.token;

  return (
    <SettingGroup label="Email" icon={<Mail />}>
      {requiresOAuthLogin ? (
        <SettingNote>Sign in with Apple, Google or GitHub to manage email notifications.</SettingNote>
      ) : shown ? (
        <>
          <SettingRow
            settingId="email-enabled"
            title="Email notifications"
            control={
              <ToggleSwitch
                ariaLabel="Email notifications"
                checked={shown.email_enabled}
                onChange={(email_enabled) => change({ email_enabled })}
              />
            }
          />
          {EMAIL_ITEMS.map(({ key, label }) => (
            <SettingRow
              key={key}
              settingId={`email-${key}`}
              sub
              title={label}
              offReason={shown.email_enabled ? null : turnOnFirst("Email notifications")}
              control={
                <ToggleSwitch
                  ariaLabel={label}
                  checked={shown.email_enabled && shown[key]}
                  disabled={!shown.email_enabled}
                  onChange={(checked) => change({ [key]: checked })}
                />
              }
            />
          ))}
        </>
      ) : error ? (
        <SettingLoadError onRetry={() => void refetch()}>Couldn&apos;t load your email settings.</SettingLoadError>
      ) : (
        // One for the main switch and one for each email; title-only, as they are.
        <SettingRowsSkeleton rows={1 + EMAIL_ITEMS.length} titleOnly label="Loading email settings" />
      )}
    </SettingGroup>
  );
}
