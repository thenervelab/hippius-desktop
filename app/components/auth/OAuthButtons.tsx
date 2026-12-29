/**
 * OAuth Login Buttons
 *
 * Reusable button components for OAuth authentication with Apple, Google, and GitHub.
 * Follows DRY principle with a single reusable button component.
 */

"use client";

import React, { useState } from "react";
import { cn } from "@/lib/utils";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { OAuthProvider } from "@/app/lib/types/oAuth";
import { LucideLoader2 } from "lucide-react";
import * as Icons from "@/components/ui/icons";
import { Button } from "@/components/ui/button";
import { useIsOnline } from "@/app/lib/hooks/useIsOnline";

interface OAuthButtonProps {
  provider: OAuthProvider;
  className?: string;
  disabled?: boolean;
}

const PROVIDER_CONFIG: Record<
  OAuthProvider,
  {
    icon: React.ComponentType<{ className?: string }>;
    label: string;
    /** The provider on its own, for a message. */
    name: string;
  }
> = {
  apple: {
    icon: Icons.Apple,
    label: "Continue with Apple",
    name: "Apple",
  },
  google: {
    icon: Icons.Google,
    label: "Continue with Google",
    name: "Google",
  },
  github: {
    icon: Icons.Github,
    label: "Continue with GitHub",
    name: "GitHub",
  },
};

/**
 * How long a button spins for a browser that never came to the front. Past
 * it the page can be asked for again; coming back to the app clears it sooner.
 */
const OPENING_TIMEOUT_MS = 15_000;

/**
 * One method: the flat grey `method` button, icon then label. While the
 * provider's page opens, a spinner takes the label's place.
 */
function AuthButton({
  icon: Icon,
  label,
  onClick,
  disabled = false,
  isLoading = false,
  className,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  isLoading?: boolean;
  className?: string;
}) {
  return (
    <Button
      type="button"
      onClick={onClick}
      disabled={disabled || isLoading}
      variant="method"
      size="method"
      aria-label={isLoading ? label : undefined}
      className={className}
    >
      {isLoading ? (
        <LucideLoader2 aria-hidden className="size-4 animate-spin" />
      ) : (
        // One width for every method, the longest label's, so the icons and
        // the words start on the same lines down the stack.
        <span className="flex w-[190px] items-center gap-3">
          <Icon className="size-4 shrink-0" />
          <span>{label}</span>
        </span>
      )}
    </Button>
  );
}

export function OAuthButton({
  provider,
  className,
  disabled,
}: OAuthButtonProps) {
  const [isLoading, setIsLoading] = useState(false);
  // The page did not open: said under the button that was pressed.
  const [failed, setFailed] = useState(false);

  React.useEffect(() => {
    if (!isLoading) return;
    const timer = setTimeout(() => setIsLoading(false), OPENING_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [isLoading]);

  React.useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        setIsLoading(false);
      }
    };

    const handleFocus = () => {
      setIsLoading(false);
    };

    setIsLoading(false);

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("focus", handleFocus);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("focus", handleFocus);
    };
  }, []);

  const handleClick = async () => {
    if (disabled) return;

    setFailed(false);
    try {
      setIsLoading(true);

      const urlParams = new URLSearchParams(window.location.search);
      const redirectParam = urlParams.get("redirect");
      if (redirectParam) {
        sessionStorage.setItem("oauth_redirect", redirectParam);
      }

      const result = await invoke<{ url: string; provider: string }>(
        "start_oauth_flow",
        { provider },
      );
      await openUrl(result.url);
    } catch (error) {
      console.error(`Failed to initiate ${provider} login:`, error);
      setIsLoading(false);
      setFailed(true);
    }
  };

  const config = PROVIDER_CONFIG[provider];

  return (
    <>
      <AuthButton
        icon={config.icon}
        label={config.label}
        onClick={handleClick}
        disabled={disabled}
        isLoading={isLoading}
        className={className}
      />
      {failed && (
        <p role="alert" className="text-center text-body-04 text-drive-danger">
          Couldn&apos;t open the {config.name} sign-in page. Check that this computer has a
          default browser, then try again.
        </p>
      )}
    </>
  );
}

export function AccessKeyButton({
  onClick,
  className,
  disabled = false,
}: {
  onClick: () => void;
  className?: string;
  disabled?: boolean;
}) {
  return (
    <AuthButton
      icon={Icons.Key}
      label="Continue with access key"
      onClick={onClick}
      disabled={disabled}
      className={className}
    />
  );
}

interface OAuthButtonsGroupProps {
  onAccessKeyClick: () => void;
  className?: string;
  disabled?: boolean;
  hideAccessKey?: boolean;
}

export function OAuthButtonsGroup({
  onAccessKeyClick,
  className,
  disabled,
  hideAccessKey = false,
}: OAuthButtonsGroupProps) {
  // Offline, a provider's page cannot load in the browser, so its button
  // waits for the connection instead of opening a page that fails.
  const online = useIsOnline();
  const providerDisabled = disabled || !online;
  return (
    <div
      className={cn("flex w-full flex-col gap-2.5", className)}
    >
      <OAuthButton provider="apple" disabled={providerDisabled} />
      <OAuthButton provider="google" disabled={providerDisabled} />
      <OAuthButton provider="github" disabled={providerDisabled} />
      {!online && (
        <p role="status" className="text-center text-body-04 text-drive-text-muted">
          You&apos;re offline. Connect to the internet to sign in.
        </p>
      )}

      {!hideAccessKey && (
        <AccessKeyButton onClick={onAccessKeyClick} disabled={disabled} />
      )}
    </div>
  );
}
