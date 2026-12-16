"use client";

import { useEffect, useState } from "react";
import { useAtomValue, useSetAtom } from "jotai";
import { AppWindow, Mail } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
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
import { cn } from "@/lib/utils";
import { SettingGroup, SettingLoadError, SettingNote, SettingRow, SettingRowsSkeleton } from "./SettingRow";
import ShareLinkEmailsSetting from "./ShareLinkEmailsSetting";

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

const EMPTY_EMAIL: EmailSettings = {
  email_enabled: false,
  low_credit_alerts: false,
  zero_balance_alerts: false,
  file_status_updates: false,
  marketing_emails: false,
};

/**
 * In the app and by email: changed together and saved with Save changes.
 * The bar with that button stays at the bottom of the window while these two
 * are on screen, so a change made at the top never looks saved when it is
 * not. Emails about share links save as they change, so they sit below it.
 */
export default function NotificationSection() {
  const { preferences, loading: preferencesLoading, loadPreferences, savePreferences } = useNotificationPreferences();
  const refreshEnabledTypes = useSetAtom(refreshEnabledTypesAtom);
  const refreshNotifications = useSetAtom(refreshNotificationsAtom);
  const [localPrefs, setLocalPrefs] = useState<Record<string, boolean>>({});

  const { oauthSession } = useWalletAuth();
  const { settings, error: emailError, refetch, updateSettings, isUpdating } = useNotificationSettings();
  const [localEmail, setLocalEmail] = useState<EmailSettings>(EMPTY_EMAIL);

  const [isSaving, setIsSaving] = useState(false);
  // Emails about share links, once the server sends them.
  const shareEmails = useAtomValue(shareNotificationsEnabledAtom);

  const isAccessKeyLogin = oauthSession?.provider === "mnemonic";
  const requiresOAuthLogin = isAccessKeyLogin || !oauthSession?.token;

  useEffect(() => {
    if (preferences.length > 0) {
      setLocalPrefs(
        preferences.reduce(
          (acc, p) => ({ ...acc, [p.id]: p.enabled }),
          {} as Record<string, boolean>
        )
      );
    }
  }, [preferences]);

  useEffect(() => {
    if (settings) setLocalEmail(settings);
  }, [settings]);

  const hasChanged =
    preferences.some((p) => p.id in localPrefs && localPrefs[p.id] !== p.enabled) ||
    (!requiresOAuthLogin &&
      settings != null &&
      (Object.keys(EMPTY_EMAIL) as (keyof EmailSettings)[]).some(
        (k) => localEmail[k] !== settings[k]
      ));

  const handleCancel = () => {
    setLocalPrefs(
      preferences.reduce(
        (acc, p) => ({ ...acc, [p.id]: p.enabled }),
        {} as Record<string, boolean>
      )
    );
    if (settings) setLocalEmail(settings);
  };

  const handleSave = async () => {
    setIsSaving(true);
    try {
      const prefsOk = await savePreferences(localPrefs);
      if (!prefsOk) {
        toast.error("Failed to save notification preferences");
        return;
      }
      // Only what was read can be written back: with the email settings not
      // loaded, `localEmail` is all off and would switch every email off.
      if (!requiresOAuthLogin && settings) {
        await updateSettings(localEmail);
      }
      await refreshEnabledTypes();
      await refreshNotifications();
      toast.success("Notification settings saved");
    } catch {
      toast.error("Failed to save notification settings");
    } finally {
      setIsSaving(false);
    }
  };

  const busy = isSaving || isUpdating;

  return (
    <>
      <div className="flex w-full min-w-0 flex-col">
        <SettingGroup label="In the app" icon={<AppWindow aria-hidden strokeWidth={1.5} />}>
          {preferences.length > 0 ? (
            preferences.map((item) => {
              const title = notificationCategoryLabel(item.label);
              return (
                <SettingRow
                  key={item.id}
                  title={title}
                  description={PREFERENCE_LINES[item.id] ?? item.description}
                  control={
                    <ToggleSwitch
                      ariaLabel={`${title} notifications`}
                      checked={localPrefs[item.id] ?? false}
                      onChange={(checked) => setLocalPrefs((prev) => ({ ...prev, [item.id]: checked }))}
                    />
                  }
                />
              );
            })
          ) : preferencesLoading ? (
            <SettingRowsSkeleton rows={4} label="Loading notification settings" />
          ) : (
            <SettingLoadError onRetry={() => void loadPreferences()}>
              Couldn&apos;t load your notification settings.
            </SettingLoadError>
          )}
        </SettingGroup>

        <SettingGroup label="Email" icon={<Mail aria-hidden strokeWidth={1.5} />}>
          {requiresOAuthLogin ? (
            <SettingNote>Sign in with Apple, Google or GitHub to manage email notifications.</SettingNote>
          ) : settings ? (
            <>
              <SettingRow
                title="Email notifications"
                control={
                  <ToggleSwitch
                    ariaLabel="Email notifications"
                    checked={localEmail.email_enabled}
                    onChange={(checked) => setLocalEmail((prev) => ({ ...prev, email_enabled: checked }))}
                  />
                }
              />
              {EMAIL_ITEMS.map(({ key, label }) => (
                <SettingRow
                  key={key}
                  sub
                  title={<span className={cn(!localEmail.email_enabled && "opacity-50")}>{label}</span>}
                  control={
                    <ToggleSwitch
                      ariaLabel={label}
                      checked={localEmail[key]}
                      disabled={!localEmail.email_enabled}
                      onChange={(checked) => setLocalEmail((prev) => ({ ...prev, [key]: checked }))}
                    />
                  }
                />
              ))}
            </>
          ) : emailError ? (
            <SettingLoadError onRetry={() => void refetch()}>Couldn&apos;t load your email settings.</SettingLoadError>
          ) : (
            <SettingRowsSkeleton rows={4} label="Loading email settings" />
          )}
        </SettingGroup>

        {/* On the page's own colour, so the rows pass under it. On the left,
            clear of the sync panel in the bottom right corner. */}
        <div className="sticky bottom-0 z-1 flex flex-wrap items-center gap-2 border-t border-drive-border bg-grey-light-200 px-4 py-3 dark:bg-black-900">
          <Button
            type="button"
            variant="secondary"
            size="xs"
            onClick={handleCancel}
            disabled={busy || !hasChanged}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            size="xs"
            onClick={() => void handleSave()}
            disabled={busy || !hasChanged}
            loading={busy}
          >
            {busy ? "Saving..." : "Save changes"}
          </Button>
          <span role="status" className="text-body-03 text-drive-text-muted">
            {hasChanged && !busy ? "You have unsaved changes." : ""}
          </span>
        </div>
      </div>

      {shareEmails && <ShareLinkEmailsSetting />}
    </>
  );
}
