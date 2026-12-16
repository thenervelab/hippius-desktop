/**
 * Access Key Login Form Component
 *
 * Simplified login flow - only takes the access key (mnemonic) and logs user in.
 * No passcode screen or wallet creation steps.
 */

"use client";

import React, { useState, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Input } from "@/components/ui/input";
import { walletLoginErrorText } from "@/app/lib/auth/walletLoginError";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import { Eye, EyeOff } from "@/components/ui/icons";
import { getVersion } from "@tauri-apps/api/app";
import { Button } from "@/components/ui/button";
import IconButton from "@/components/ui/IconButton";
import { useMainWindowCaptureProtection } from "@/app/lib/hooks/useMainWindowCaptureProtection";
import { AuthCard, AuthLegal } from "./AuthCard";

interface AccessKeyLoginFormProps {
  onBack: () => void;
  /** What the way back is called: where `onBack` goes. */
  backLabel?: string;
}

export function AccessKeyLoginForm({
  onBack,
  backLabel = "Back to sign-in options",
}: AccessKeyLoginFormProps) {
  const [mnemonic, setMnemonic] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [logginIn, setLoggingIn] = useState(false);
  const [version, setVersion] = useState<string>("");
  const [showSecret, setShowSecret] = useState(false);
  // A shown access key stays out of screenshots and screen sharing.
  useMainWindowCaptureProtection(showSecret && mnemonic.length > 0);

  const router = useRouter();
  const searchParams = useSearchParams();
  const { login } = useWalletAuth();

  useEffect(() => {
    getVersion().then((v) => setVersion(v));
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mnemonic.trim()) {
      setError("Please enter your access key");
      return;
    }

    setError(null);
    setLoggingIn(true);

    try {
      // login() returns the substrate address directly — no localStorage parsing needed.
      // The welcome notification is now created by Rust in
      // login_with_mnemonic::ensure_welcome_notification, user-scoped
      // dedup makes it a no-op on repeat logins.
      await login(mnemonic.trim());

      const redirectPath = searchParams.get("redirect") || "/";
      router.replace(redirectPath);
    } catch (error) {
      console.error("Failed to login with access key:", error);
      // Rust's refusal does not say whether the key or the connection was at
      // fault, so an offline computer is asked first: the key may be right.
      setError(
        navigator.onLine
          ? walletLoginErrorText(error)
          : "You're offline. Connect to the internet and try again.",
      );
      setLoggingIn(false);
    }
  };

  return (
    <div className="opacity-0 animate-fade-in-0.5 w-full flex justify-center">
      <AuthCard title="Sign in with your access key">
        <form onSubmit={handleLogin} className="flex flex-col gap-4">
          <Input
            id="accessKey"
            label="Access key"
            fieldSize="gate"
            placeholder="Enter or paste seed words here"
            type={showSecret ? "text" : "password"}
            value={mnemonic}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
              setMnemonic(e.target.value)
            }
            autoComplete="off"
            spellCheck={false}
            disabled={logginIn}
            aria-invalid={Boolean(error)}
            endAdornment={
              <IconButton
                label={showSecret ? "Hide access key" : "Show access key"}
                size="xs"
                onClick={() => setShowSecret((s) => !s)}
              >
                {showSecret ? <EyeOff /> : <Eye />}
              </IconButton>
            }
          />

          {error && (
            <p className="text-body-04 text-drive-danger" role="alert">
              {error}
            </p>
          )}

          <div className="flex flex-col gap-2">
            <Button
              type="submit"
              variant="primary"
              size="gate"
              loading={logginIn}
            >
              Sign in
            </Button>

            <Button
              type="button"
              variant="ghost"
              size="gate"
              onClick={onBack}
              disabled={logginIn}
            >
              {backLabel}
            </Button>
          </div>
        </form>

        <AuthLegal version={version} />
      </AuthCard>
    </div>
  );
}
