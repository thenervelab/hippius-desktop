"use client";

import { useEffect, useState } from "react";

import { ownInviteKey, type OwnInviteKey } from "@/app/lib/tauri/sharedDrives";
import { useUnlockCount } from "@/app/components/page-sections/shares/insights/useUnlockCount";
import { SettingsCard } from "./SettingsCard";

/**
 * This account's full address and the fingerprint of the invite key it
 * publishes. Whoever approves a drive invitation to this account sees the
 * same two, and asks the recipient to confirm them before "Approve anyway".
 * The fingerprint is absent while the app is locked (the key is derived from
 * the recovery phrase, which is not in memory then), and read again when
 * the app unlocks, so the card fills in without leaving Settings.
 */
export default function InviteKeySection() {
  const [key, setKey] = useState<OwnInviteKey | null>(null);
  const unlocks = useUnlockCount();

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const k = await ownInviteKey();
        if (alive) setKey(k);
      } catch {
        // Signed out or not ready: nothing to show.
        if (alive) setKey(null);
      }
    })();
    return () => {
      alive = false;
    };
  }, [unlocks]);

  if (!key) return null;
  return (
    <SettingsCard label="Invite key">
      <div className="space-y-2 px-3 py-3 text-sm text-grey-10 dark:text-white">
        <p className="text-xs text-grey-50 dark:text-grey-dark-600">
          When someone shares a drive with you by email, they may ask you to confirm these.
        </p>
        <div>
          <p className="text-xs text-grey-50 dark:text-grey-dark-600">Your account</p>
          <p className="break-all font-mono text-xs" data-testid="own-account">
            {key.account}
          </p>
        </div>
        <div>
          <p className="text-xs text-grey-50 dark:text-grey-dark-600">Invite key fingerprint</p>
          <p className="font-mono text-xs" data-testid="own-key-fingerprint">
            {key.fingerprint ?? "Unlock the app to show it"}
          </p>
        </div>
      </div>
    </SettingsCard>
  );
}
