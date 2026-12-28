"use client";

import React, { useCallback, useEffect } from "react";
import { KeyRound } from "lucide-react";
import { useAtomValue, useSetAtom } from "jotai";
import Banner from "@/components/ui/Banner";
import { Button } from "@/components/ui/button";
import { syncRequiresReauthAtom } from "@/app/lib/global-atoms/unpinAtoms";
import { checkRecoveryState } from "@/app/lib/utils/recovery";
import { useUnlockFlow } from "@/app/lib/hooks/useUnlockFlow";

interface SyncReauthRequiredAlertProps {
  className?: string;
  variant?: "banner" | "compact";
}

/**
 * Alert shown when sync can't recover the encryption mnemonic on this
 * device — `AuthInfo.mnemonic` is `None` and the sync engine is wedged
 * behind the encrypted `drive_password` chicken-and-egg lock.
 *
 * The recovery affordance depends on how the user signs in, so the
 * banner branches on `authType` (presentation only — Rust owns the
 * recovery decision):
 *
 * - **Mnemonic users** re-enter their seed phrase via the normal
 *   login flow, so the CTA routes to `/login?reauth=1`.
 * - **OAuth users** typically never saw a seed phrase — their path is
 *   the recovery ("unlock") password. The CTA re-runs Rust's
 *   `check_recovery_state` and adopts any non-`proceed` flow into
 *   `activeRecoveryCheckAtom`, which mounts `AccountRecoveryDialog`
 *   (Unlock / retry / signup — Rust decides which). Only when Rust
 *   answers `proceed` (server definitively has no blob to unlock) does
 *   it fall back to the seed-phrase form, the last remaining path.
 *
 * Mirrors the deleted `SyncStoppedAlert` component (commit
 * `6f467abe`) — same visual language, same two-variant layout, same
 * mount point in the DriveContainer alerts stack — but with a
 * different trigger (the `syncRequiresReauthAtom`) and a dedicated
 * call-to-action button.
 *
 * The atom is set from `result.syncRequiresReauth` on session
 * restore or when `ensure_sync_mnemonic` fails with
 * `MasterMnemonicUnrecoverable`, and cleared to `false` after a
 * successful `login_with_mnemonic`, so the banner vanishes as soon as
 * the user completes the re-entry flow.
 *
 * Returns `null` when no reauth is required — safe to mount
 * unconditionally anywhere a sync-related alert would live.
 */
export const SyncReauthRequiredAlert: React.FC<SyncReauthRequiredAlertProps> = ({
  className,
  variant = "banner",
}) => {
  const needsReauth = useAtomValue(syncRequiresReauthAtom);
  const setNeedsReauth = useSetAtom(syncRequiresReauthAtom);
  const { unlock, busy, isOAuth } = useUnlockFlow();

  // Self-dismiss a stale banner.
  //
  // `syncRequiresReauthAtom` is cleared after a successful
  // `login_with_mnemonic` -- which an OAuth user never performs, so once the
  // flag was raised it could not come down, and the banner outlived the
  // condition it described. It is raised during session restore, before the
  // keychain has rehydrated the mnemonic, so it is routinely raised on a
  // device that turns out to be perfectly healthy. Re-ask Rust on mount and
  // stand down when it says local is authoritative.
  const verifyStillNeeded = useCallback(async () => {
    try {
      const check = await checkRecoveryState();
      if (check.recommendedFlow === "proceed" && check.canDecryptLocal) {
        setNeedsReauth(false);
      }
    } catch {
      // Leave the banner up: an unreachable server is not evidence that the
      // device is fine, and the button re-checks anyway.
    }
  }, [setNeedsReauth]);

  useEffect(() => {
    if (needsReauth && isOAuth) void verifyStillNeeded();
  }, [needsReauth, isOAuth, verifyStillNeeded]);

  if (!needsReauth) return null;

  const handleReauth = () => void unlock();

  const title = isOAuth
    ? "Sync needs your unlock password"
    : "Sync needs your access key";
  const body = isOAuth
    ? "You're still signed in, but this computer can't open your files. Enter your unlock password, or your recovery seed if you forgot the password."
    : "You're still signed in, but this computer doesn't have your access key, so sync can't open your files. Enter it again to continue.";
  const cta = isOAuth ? "Enter unlock password" : "Enter access key";
  const compactText = isOAuth
    ? "Sync needs your unlock password to continue."
    : "Sync needs your access key to continue.";
  const compactCta = isOAuth ? "Unlock" : "Re-enter";

  if (variant === "compact") {
    return (
      <Banner
        tone="warning"
        icon={KeyRound}
        title={compactText}
        className={className}
        role="alert"
        actions={
          <Button variant="primary" size="xs" onClick={handleReauth} disabled={busy}>
            {compactCta}
          </Button>
        }
      />
    );
  }

  return (
    <Banner
      tone="warning"
      icon={KeyRound}
      title={title}
      className={className}
      role="alert"
      actions={
        <Button variant="primary" size="xs" onClick={handleReauth} disabled={busy}>
          {cta}
        </Button>
      }
    >
      {body}
    </Banner>
  );
};

export default SyncReauthRequiredAlert;
