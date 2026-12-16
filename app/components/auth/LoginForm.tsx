/* eslint-disable @typescript-eslint/no-explicit-any */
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
import { Button } from "@/components/ui/button";

export function LoginForm({
  onHideHeaderChange,
}: {
  onHideHeaderChange?: (hide: boolean) => void;
}) {
  const searchParams = useSearchParams();
  // In re-auth mode (`/login?reauth=1`, from the sync re-auth banner) jump
  // straight to the seed-phrase form instead of the OAuth chooser — that's the
  // surface that re-enters the seed and clears the re-auth banner (audit R-13).
  const [showAccessKeyForm, setShowAccessKeyForm] = useState(
    searchParams.get("reauth") === "1",
  );
  const [showRecover, setShowRecover] = useState(false);
  const [version, setVersion] = useState<string>("");
  const router = useRouter();
  const { isAuthenticated } = useWalletAuth();

  // Dev OAuth callback URL injector. In `pnpm tauri:dev` / `pnpm tauri:static`
  // builds the macOS deep-link routing to `hippiusapp://` usually points at the
  // installed .app, not the dev binary, so we can't test OAuth end-to-end
  // without a full DMG rebuild. This panel short-circuits that: paste the
  // callback URL the browser produced (copy it from the Network tab on the
  // Drive web app's drive.hippius.com/auth/callback, which never logs it),
  // hit "Inject", and the app routes through exactly the same Rust logic a
  // real deep link would trigger.
  //
  // Env-gated so a production build can never ship the panel enabled:
  // the flag is unset in normal builds, so this resolves to `false`.
  // Enable it for an OAuth/recovery debugging session with
  //     NEXT_PUBLIC_DEV_OAUTH_INJECTOR=1 pnpm tauri:dev   (or tauri:static)
  // Next.js inlines NEXT_PUBLIC_* at `next build`, so the comparison is
  // a compile-time constant — no runtime env access in the static export.
  // Tracked with the `DEV_OAUTH_INJECTOR` comment — grep for it when cleaning up.
  const showDevOAuthInjector =
    process.env.NEXT_PUBLIC_DEV_OAUTH_INJECTOR === "1"; // DEV_OAUTH_INJECTOR
  const [devOAuthUrl, setDevOAuthUrl] = useState("");
  const [devOAuthStatus, setDevOAuthStatus] = useState<string | null>(null);

  const handleDevInjectOAuthUrl = async () => {
    const trimmed = devOAuthUrl.trim();
    if (!trimmed) return;
    try {
      setDevOAuthStatus("Parsing...");
      const { invoke } = await import("@tauri-apps/api/core");
      const result = await invoke<{
        isCallback: boolean;
        callbackPath: string | null;
        dedupKey: string | null;
      }>("parse_oauth_deep_link", { url: trimmed });
      if (result.isCallback && result.callbackPath) {
        // Same storage rule as the live handler: persist the token-free
        // dedupKey, never the raw URL (audit S-1).
        setDevOAuthStatus("Routing to /auth/callback");
        if (result.dedupKey) {
          localStorage.setItem("last_processed_deep_link", result.dedupKey);
        }
        localStorage.setItem(
          "last_processed_deep_link_time",
          Date.now().toString(),
        );
        router.push(result.callbackPath);
      } else {
        setDevOAuthStatus("Not an OAuth callback URL.");
      }
    } catch (e: any) {
      setDevOAuthStatus(`Error: ${e?.message || String(e)}`);
    }
  };

  // ✅ Deep link debug state (temporary)
  // const [dlRaw, setDlRaw] = useState<string | null>(null);
  // const [dlLogs, setDlLogs] = useState<string[]>([]);

  // const addDlLog = (msg: string) => {
  //     const t = new Date().toISOString().split("T")[1].slice(0, 12);
  //     setDlLogs((p) => [...p, `[${t}] ${msg}`]);
  // };

  // const dlParsed = useMemo(() => {
  //     if (!dlRaw) return null;
  //     try {
  //         const u = new URL(dlRaw);
  //         return {
  //             scheme: u.protocol.replace(":", ""),
  //             host: u.host,
  //             path: u.pathname,
  //             params: Object.fromEntries(u.searchParams.entries()),
  //         };
  //     } catch {
  //         return { raw: dlRaw };
  //     }
  // }, [dlRaw]);

  useEffect(() => {
    getVersion().then((v) => setVersion(v));
  }, []);

  useEffect(() => {
    // Notify parent when header visibility should change
    if (onHideHeaderChange) {
      onHideHeaderChange(showAccessKeyForm);
    }
  }, [showAccessKeyForm, onHideHeaderChange]);

  // The deep-link listener that used to live here moved to the globally
  // mounted <DeepLinkListener /> (AppShell) — a callback arriving while
  // this page was NOT mounted (the /auth/callback error screen, the
  // splash, the home page) was silently dropped (audit M-3).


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

        {showDevOAuthInjector && (
          <div className="w-full rounded-lg border border-dashed border-drive-border-strong bg-drive-muted p-3">
            <p className="mb-2 text-body-04 text-drive-text">
              Dev: inject OAuth callback URL
            </p>
            <p className="mb-2 text-body-04 text-drive-text-muted">
              Paste the <code>hippiusapp://auth/callback?...</code> URL.
            </p>
            <textarea
              value={devOAuthUrl}
              onChange={(e) => setDevOAuthUrl(e.target.value)}
              placeholder="hippiusapp://auth/callback?code=...&state=...&username=...&id=..."
              className="mb-2 h-20 w-full rounded-md border border-drive-border bg-drive-surface p-2 font-mono text-[11px] text-drive-text"
            />
            <div className="flex items-center justify-between gap-2">
              <Button
                type="button"
                variant="primary"
                size="mini"
                onClick={handleDevInjectOAuthUrl}
              >
                Inject
              </Button>
              {devOAuthStatus && (
                <span className="text-body-04 text-drive-text-muted">
                  {devOAuthStatus}
                </span>
              )}
            </div>
          </div>
        )}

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
