/**
 * Main Login Form Component
 *
 * Displays OAuth login options (Apple, Google, GitHub) and Access Key option.
 * Handles switching between OAuth flow and traditional access key authentication.
 */

"use client";

import { useState, useEffect } from "react";
import { OAuthButtonsGroup } from "./OAuthButtons";
import { AccessKeyLoginForm } from "./AccessKeyLoginForm";
import { RecoverAccountDialog } from "./RecoverAccountDialog";
import { getVersion } from "@tauri-apps/api/app";
import { useRouter, useSearchParams } from "next/navigation";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import { AuthCard, AuthLegal } from "./AuthCard";
import DevCallbackForm, { DEV_CALLBACK_FORM_ENABLED } from "./DevCallbackForm";
import { Button } from "@/components/ui/button";

export function LoginForm({
  onHideHeaderChange,
}: {
  onHideHeaderChange?: (hide: boolean) => void;
}) {
  const searchParams = useSearchParams();
  // In re-auth mode (`/login?reauth=1`, from the sync re-auth banner) jump
  // straight to the seed-phrase form instead of the OAuth chooser — that's the
  // surface that re-enters the seed and clears the re-auth banner.
  const [showAccessKeyForm, setShowAccessKeyForm] = useState(
    searchParams.get("reauth") === "1",
  );
  const [showRecover, setShowRecover] = useState(false);
  const [version, setVersion] = useState<string>("");
  const router = useRouter();
  const { isAuthenticated } = useWalletAuth();

  useEffect(() => {
    getVersion().then((v) => setVersion(v));
  }, []);

  useEffect(() => {
    // Notify parent when header visibility should change
    if (onHideHeaderChange) {
      onHideHeaderChange(showAccessKeyForm);
    }
  }, [showAccessKeyForm, onHideHeaderChange]);

  // Still signed in: the form was opened from the app to unlock this computer.
  // The way back is the app, not the sign-in options, whose callbacks are
  // ignored while a session is live (DeepLinkListener).
  if (showAccessKeyForm && isAuthenticated) {
    return (
      <AccessKeyLoginForm onBack={() => router.replace("/")} backLabel="Back to Hippius" />
    );
  }

  if (showAccessKeyForm) {
    return <AccessKeyLoginForm onBack={() => setShowAccessKeyForm(false)} />;
  }

  return (
    <div className="opacity-0 animate-fade-in-0.5 w-full flex justify-center">
      <AuthCard title="Sign in to Hippius Drive">
        <OAuthButtonsGroup
          onAccessKeyClick={() => setShowAccessKeyForm(true)}
        />

        {DEV_CALLBACK_FORM_ENABLED && <DevCallbackForm />}

        <Button
          type="button"
          variant="link"
          size="compact"
          className="self-center"
          onClick={() => setShowRecover(true)}
        >
          Recover an account with your recovery seed
        </Button>

        <AuthLegal version={version} />
      </AuthCard>

      <RecoverAccountDialog open={showRecover} onClose={() => setShowRecover(false)} />
    </div>
  );
}
