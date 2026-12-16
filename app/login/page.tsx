"use client";

import { useState, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useAtomValue } from "jotai";
import { LoginForm } from "@/app/components/auth/LoginForm";
import AuthLayout from "@/components/auth/AuthLayout";
import { AUTH_BACKDROP_CLASS } from "@/components/auth/authBackdrop";
import DeviceUnlinkedNotice from "@/components/auth/DeviceUnlinkedNotice";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import { syncRequiresReauthAtom } from "@/app/lib/global-atoms/unpinAtoms";

export default function LoginPage() {
  const [hideHeader, setHideHeader] = useState(false);
  const { isAuthenticated } = useWalletAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const needsReauth = useAtomValue(syncRequiresReauthAtom);

  // Re-auth mode: an authenticated user whose OS keychain lost the seed phrase
  // arrives here via `/login?reauth=1` (the sync re-auth banner) to re-enter
  // it, so they must not be sent home yet. Once `login()` has the seed and
  // clears `syncRequiresReauthAtom`, the redirect below takes them there.
  const reauthMode = searchParams.get("reauth") === "1" && needsReauth;

  // Redirect to home if already authenticated (unless we're in re-auth mode).
  useEffect(() => {
    if (isAuthenticated && !reauthMode) {
      router.replace("/");
    }
  }, [isAuthenticated, reauthMode, router]);

  // Don't render login form if authenticated (prevents flash) — but keep it
  // mounted in re-auth mode so the seed-phrase form is reachable.
  if (isAuthenticated && !reauthMode) {
    return null;
  }

  return (
    <div className={`fixed inset-0 ${AUTH_BACKDROP_CLASS}`}>
      <AuthLayout hideHeader={hideHeader}>
        <LoginForm onHideHeaderChange={setHideHeader} />
      </AuthLayout>
      {/* Why the account was signed out, when another device unlinked this
          computer (`this_device_unlinked`). Renders nothing otherwise. */}
      <DeviceUnlinkedNotice />
    </div>
  );
}
