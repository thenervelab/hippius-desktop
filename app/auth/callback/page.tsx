/**
 * OAuth Callback Page
 * 
 * Handles OAuth redirects from Google, GitHub, and Apple.
 * Exchanges authorization code for token and establishes persistent session.
 */

"use client";

import { useEffect, useState, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { invoke } from "@tauri-apps/api/core";
import { useSetAtom } from "jotai";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import { Loader2 } from "lucide-react";
import type { OAuthSession } from "@/app/lib/types/oAuth";
import {
    clearOAuthSessionHint,
    oauthSessionHintState,
    persistOAuthSessionHint,
} from "@/app/lib/auth/oauthSessionHint";
import { oauthCallbackErrorMessage } from "@/app/lib/auth/oauthCallbackError";
import { activeRecoveryCheckAtom } from "@/app/lib/global-atoms/recoveryAtoms";
import { checkRecoveryState } from "@/app/lib/utils/recovery";
import { Button } from "@/components/ui/button";
import AppVersion from "@/components/ui/AppVersion";
import { TITLEBAR_BAND_H_44 } from "@/app/lib/utils/platformChrome";
import { AuthCard } from "@/components/auth/AuthCard";
import { AUTH_BACKDROP_CLASS } from "@/components/auth/authBackdrop";
import SignInConfirmDialog from "@/components/auth/SignInConfirmDialog";

/** The session `complete_oauth_flow` / `confirm_oauth_sign_in` return. */
type OAuthSessionPayload = {
    token: string;
    userId: number;
    username: string;
    email: string;
    substrateAddress: string;
    provider: string;
    expiresAt: string;
};

/** How long "Signing you in" waits before it offers the way back, as on Drive web. */
const SIGN_IN_STALL_MS = 8000;

/** What Rust did with the callback (`OAuthCompletion` in oauth.rs). */
type OAuthCompletion =
    | { status: "signedIn"; session: OAuthSessionPayload }
    | { status: "confirmAccount"; confirmId: string; account: string };

export default function OAuthCallbackPage() {
    const router = useRouter();
    const searchParams = useSearchParams();
    const { setOAuthSession } = useWalletAuth();
    const setRecoveryCheck = useSetAtom(activeRecoveryCheckAtom);
    const [error, setError] = useState<string | null>(null);
    const hasProcessed = useRef(false);
    // Set while "Sign in as <account>?" is waiting for an answer.
    const [confirm, setConfirm] = useState<{ confirmId: string; account: string } | null>(null);
    // Past SIGN_IN_STALL_MS with no answer, the card says so and offers the
    // way back, so a hand-off that never finishes is not a spinner forever.
    const [stalled, setStalled] = useState(false);

    // Everything after Rust has persisted the session, shared by a direct
    // sign-in and a confirmed one.
    const finishSignIn = async (result: OAuthSessionPayload) => {
        // Map Rust result to OAuthSession for the auth context
        const session: OAuthSession = {
            token: result.token,
            userId: result.userId,
            username: result.username,
            email: result.email,
            substrateAddress: result.substrateAddress,
            provider: result.provider as OAuthSession["provider"],
            expiresAt: result.expiresAt,
        };

        // Store in localStorage for session restoration on boot
        persistOAuthSessionHint(session);

        // Update auth context with OAuth session. The welcome
        // notification is created by Rust inside the sign-in via
        // `ensure_welcome_notification`, so there is no FE-side
        // addNotification call here.
        await setOAuthSession(session);

        // Populate the recovery atom BEFORE navigating so the
        // AccountRecoveryDialog renders in the same tick the
        // (pages) layout mounts. The backend also emits
        // `oauth_recovery_check_needed` during the sign-in and the
        // layout's RecoveryEventListener picks that up; this explicit
        // check is the primary path (no race between emit and
        // subscribe), the event is belt-and-braces.
        try {
            const recoveryCheck = await checkRecoveryState();
            setRecoveryCheck(recoveryCheck);
        } catch (err) {
            console.warn("[OAuthCallback] Recovery check failed:", err);
            // Fall through: the event listener and Rust gate
            // will still fire the dialog on the next tick.
        }

        // Get redirect path from URL params, sessionStorage, or default
        const urlRedirect = searchParams.get("redirect");
        const storedRedirect = sessionStorage.getItem("oauth_redirect");
        const redirectPath = urlRedirect || storedRedirect || "/";

        // Clean up - remove all OAuth-related session storage
        sessionStorage.removeItem("oauth_redirect");

        // Use replace to avoid back button issues
        router.replace(redirectPath);
    };

    const confirmSignIn = async () => {
        if (!confirm) return;
        setConfirm(null);
        try {
            const result = await invoke<OAuthSessionPayload>("confirm_oauth_sign_in", {
                confirmId: confirm.confirmId,
            });
            await finishSignIn(result);
        } catch (err) {
            console.error("[OAuthCallback] Failed to confirm sign-in:", err);
            setError(oauthCallbackErrorMessage(err));
        }
    };

    const cancelSignIn = () => {
        if (!confirm) return;
        const { confirmId } = confirm;
        setConfirm(null);
        invoke("cancel_oauth_sign_in", { confirmId }).catch((err) =>
            console.warn("[OAuthCallback] Failed to cancel sign-in:", err),
        );
        sessionStorage.setItem("manual_navigation", "true");
        router.replace("/login");
    };

    useEffect(() => {
        // Prevent multiple executions
        if (hasProcessed.current) {
            return;
        }

        const handleCallback = async () => {
            try {
                hasProcessed.current = true;
                // Before the parameters: after a restart the system can send an
                // old callback again while somebody is signed in.
                const hint = oauthSessionHintState();
                if (hint === "live") {
                    router.replace("/");
                    return;
                }
                if (hint === "expired") clearOAuthSessionHint();

                // Fix malformed URL with multiple question marks (backend issue workaround)
                // Example: ?source=desktop?code=xxx should be ?source=desktop&code=xxx
                let fixedSearchParams: URLSearchParams | null = null;
                if (typeof window !== "undefined") {
                    const currentUrl = window.location.href;
                    const questionMarkCount = (currentUrl.match(/\?/g) || []).length;

                    if (questionMarkCount > 1) {
                        const fixedUrl = currentUrl.replace(/\?/, "?FIRST?").replace(/\?/g, "&").replace(/\?FIRST\?/, "?");
                        const url = new URL(fixedUrl);
                        fixedSearchParams = url.searchParams;
                    }
                }

                const paramsToUse = fixedSearchParams || searchParams;

                const code = paramsToUse.get("code") || undefined;
                // `state` is the sign-in request id start_oauth_flow put in
                // the callback URL. Forward it to Rust unchanged:
                // complete_oauth_flow refuses a callback whose state does
                // not match a sign-in this app started. Nothing else in the
                // URL names the account; that comes from the server.
                const state = paramsToUse.get("state") || undefined;
                const error = paramsToUse.get("error") || undefined;
                const errorDescription = paramsToUse.get("error_description") || undefined;

                if (!code && !error) {
                    router.replace("/login");
                    return;
                }

                const completion = await invoke<OAuthCompletion>("complete_oauth_flow", {
                    params: {
                        code: code || null,
                        state: state || null,
                        error: error || null,
                        errorDescription: errorDescription || null,
                    },
                });

                if (completion.status === "confirmAccount") {
                    // A different account from the one on this computer:
                    // Rust holds the session until the user answers.
                    setConfirm({ confirmId: completion.confirmId, account: completion.account });
                    return;
                }

                await finishSignIn(completion.session);
            } catch (err) {
                console.error("[OAuthCallback] Failed to process callback:", err);
                setError(oauthCallbackErrorMessage(err));
            }
        };

        handleCallback();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const waiting = !error && !confirm;
    useEffect(() => {
        if (!waiting) return;
        const timer = window.setTimeout(() => setStalled(true), SIGN_IN_STALL_MS);
        return () => window.clearTimeout(timer);
    }, [waiting]);

    const backToSignIn = () => {
        // Mark as manual navigation to prevent deep link re-processing
        sessionStorage.setItem("manual_navigation", "true");
        router.replace("/login");
    };

    // Reached straight from the sign-in screen, so it stands on the same
    // backdrop with the same card: going from one to the other changes only
    // what the card says. It covers the whole window, so it brings its own
    // strip to drag the window by.
    return (
        <div className={`fixed inset-0 z-50 flex items-center justify-center overflow-hidden p-6 ${AUTH_BACKDROP_CLASS}`}>
            <div data-tauri-drag-region className={`absolute inset-x-0 top-0 ${TITLEBAR_BAND_H_44}`} />
            <AuthCard
                title={error ? "We couldn't sign you in" : "Signing you in"}
                description={error ?? (stalled && waiting ? "Taking longer than usual." : undefined)}
            >
                {error ? (
                    <Button type="button" variant="primary" size="gate" onClick={backToSignIn}>
                        Back to sign in
                    </Button>
                ) : (
                    <>
                        <Loader2
                            aria-hidden
                            className="size-5 animate-spin self-center text-drive-accent"
                        />
                        {stalled && waiting ? (
                            <Button type="button" variant="secondary" size="gate" onClick={backToSignIn}>
                                Back to sign in
                            </Button>
                        ) : null}
                    </>
                )}

                <p className="text-center text-body-04 text-drive-text-muted">
                    Version <AppVersion />
                </p>
            </AuthCard>
            {confirm ? (
                <SignInConfirmDialog
                    account={confirm.account}
                    onSignIn={confirmSignIn}
                    onCancel={cancelSignIn}
                />
            ) : null}
        </div>
    );
}
