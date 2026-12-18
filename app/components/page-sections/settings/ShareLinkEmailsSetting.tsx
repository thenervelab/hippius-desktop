"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAtomValue } from "jotai";
import { Link2 } from "lucide-react";
import { toast } from "sonner";

import { SegmentedControl } from "@/components/ui/SegmentedControl";
import ToggleSwitch from "@/components/ui/ToggleSwitch";
import { LinkEmailsNeedSignIn } from "@/app/components/page-sections/drive/SecureLinkSection";
import {
  canReceiveLinkEmails,
  getNotificationPreferences,
  type Digest,
  type NotificationPreferences,
} from "@/app/lib/tauri/shareInsights";
import { setNotificationPreferences } from "@/app/lib/tauri/shareLinkWrites";
import { errorMessage } from "@/app/lib/utils/errorUtils";
import {
  shareEventNotificationsEnabledAtom,
  shareLinkNotificationsEnabledAtom,
} from "@/app/lib/global-atoms/sharesAtoms";
import { SettingGroup, SettingLoadError, SettingRow, SettingRowsSkeleton } from "./SettingRow";

const DIGEST_OPTIONS: ReadonlyArray<{ value: Digest; label: string }> = [
  { value: "weekly", label: "Weekly" },
  { value: "daily", label: "Daily" },
  { value: "off", label: "Off" },
];

/**
 * The emails about share links (the ones the console offers): a link's first
 * views, new comments, and a summary, plus return visits
 * (`share_link_notifications`) and NDA accepts and refused viewers
 * (`share_event_notifications`), each shown only while the server says it
 * sends that email and the preferences carry it. Each change is saved at
 * once, and put back if the server refuses it. Shown only when the server
 * sends these emails (`share_notifications`). An account with no email
 * address (an access-key sign-in) gets one line instead of the switches.
 */
export default function ShareLinkEmailsSetting() {
  const visitEmails = useAtomValue(shareLinkNotificationsEnabledAtom);
  const eventEmails = useAtomValue(shareEventNotificationsEnabledAtom);
  const [prefs, setPrefs] = useState<NotificationPreferences | null>(null);
  const [noEmail, setNoEmail] = useState(false);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const alive = useRef(true);

  const load = useCallback(() => {
    setFailed(false);
    canReceiveLinkEmails()
      .then(async (canReceive) => {
        if (!canReceive) {
          if (alive.current) setNoEmail(true);
          return;
        }
        const p = await getNotificationPreferences();
        if (alive.current) setPrefs(p);
      })
      .catch(() => alive.current && setFailed(true));
  }, []);

  useEffect(() => {
    alive.current = true;
    load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  const change = async (patch: Partial<NotificationPreferences>) => {
    if (!prefs) return;
    const before = prefs;
    const next = { ...prefs, ...patch };
    setPrefs(next);
    setSaving(true);
    try {
      await setNotificationPreferences(next);
    } catch (err) {
      setPrefs(before);
      toast.error(`Couldn't save that. ${errorMessage(err)}`);
    } finally {
      setSaving(false);
    }
  };

  /** One email's row: its name, when it is sent, and its switch. */
  const row = (
    settingId: string,
    title: string,
    description: string,
    checked: boolean,
    save: (on: boolean) => void,
  ) => (
    <SettingRow
      settingId={settingId}
      title={title}
      description={description}
      control={
        <ToggleSwitch
          ariaLabel={title}
          checked={checked}
          // One save at a time; the switch keeps the focus meanwhile.
          disabled={saving}
          focusableWhenDisabled
          onChange={save}
        />
      }
    />
  );

  return (
    <SettingGroup label="Emails about your links" icon={<Link2 />}>
      {noEmail ? (
        <LinkEmailsNeedSignIn className="max-w-[640px] text-body-03" />
      ) : failed ? (
        <SettingLoadError onRetry={load}>Couldn&apos;t load these settings right now.</SettingLoadError>
      ) : !prefs ? (
        <SettingRowsSkeleton rows={3} label="Loading link email settings" />
      ) : (
        <>
          {row(
            "link-first-views",
            "First views",
            visitEmails
              ? "When a link is opened for the first time, and after each visit on links set to Every visit."
              : "When a link is opened for the first time.",
            prefs.firstViews,
            (firstViews) => void change({ firstViews }),
          )}
          {visitEmails &&
            prefs.returnVisits !== undefined &&
            row(
              "link-return-visits",
              "Return visits",
              "When people come back to a link a day or more later.",
              prefs.returnVisits,
              (returnVisits) => void change({ returnVisits }),
            )}
          {row(
            "link-comments",
            "New comments",
            "Comments are encrypted, so the email says how many, not what they say.",
            prefs.comments,
            (comments) => void change({ comments }),
          )}
          {eventEmails &&
            prefs.ndaAccepts !== undefined &&
            row("link-nda", "NDA accepted", "When people accept the NDA on a link.", prefs.ndaAccepts, (ndaAccepts) =>
              void change({ ndaAccepts }),
            )}
          {eventEmails &&
            prefs.gateRefusals !== undefined &&
            row(
              "link-refused",
              "Refused viewers",
              "When your allow list turns someone away, with a link to let them in.",
              prefs.gateRefusals,
              (gateRefusals) => void change({ gateRefusals }),
            )}
          <SettingRow
            settingId="link-summary"
            title="Summary"
            description="Views and comments across all your links."
            control={
              <SegmentedControl<Digest>
                size="compact"
                ariaLabel="Summary"
                options={DIGEST_OPTIONS}
                value={prefs.digest}
                disabled={saving}
                onChange={(digest) => void change({ digest })}
              />
            }
          />
        </>
      )}
    </SettingGroup>
  );
}
