"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { isTauri } from "@tauri-apps/api/core";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import {
  parseOAuthDeepLink,
  rememberProcessedDeepLink,
  wasDeepLinkProcessed,
} from "@/app/lib/auth/deepLinkDedup";
import { oauthSessionHintState } from "@/app/lib/auth/oauthSessionHint";

/**
 * Opens `/auth/callback` when the browser sends a sign-in back to the app.
 *
 * Mounted once for the whole main window, not on the login page: a callback
 * can arrive on any route (the error screen of a first attempt, the splash, or
 * the home page, since macOS sends the launching link again on activation).
 *
 * Rust reads the link. Anything that is not a sign-in callback, such as the
 * Finder extension's `hippiusapp://open`, is left alone here.
 */
export default function DeepLinkListener() {
  const router = useRouter();
  const { isAuthenticated } = useWalletAuth();
  // Ref so the long-lived deep-link subscription reads the CURRENT auth
  // state at event time instead of the value captured at mount.
  const isAuthenticatedRef = useRef(isAuthenticated);
  useEffect(() => {
    isAuthenticatedRef.current = isAuthenticated;
  }, [isAuthenticated]);

  useEffect(() => {
    if (typeof window === "undefined" || !isTauri()) return;

    let disposed = false;
    let unlisten: null | (() => void) = null;

    const handleDeepLink = async (url: string, isInitial: boolean) => {
      try {
        // The launching link is skipped once the person has gone back to the
        // sign-in screen themselves.
        if (isInitial && sessionStorage.getItem("manual_navigation") === "true") {
          sessionStorage.removeItem("manual_navigation");
          return;
        }

        const link = await parseOAuthDeepLink(url);
        if (!link.isCallback || !link.callbackPath) return;

        // Somebody is signed in, whichever way: a stray or repeated callback
        // must not replace their session.
        if (isAuthenticatedRef.current) return;

        // At boot the session may not be restored yet. A live hint says the
        // callback is a repeat, not a sign-in in progress.
        if (oauthSessionHintState() === "live") {
          router.replace("/");
          return;
        }

        if (wasDeepLinkProcessed(url, link.dedupKey)) return;
        rememberProcessedDeepLink(link.dedupKey);
        router.push(link.callbackPath);
      } catch (e) {
        console.error("[DeepLinkListener] Failed to process deep link:", e);
      }
    };

    (async () => {
      try {
        const { getCurrent, onOpenUrl } = await import("@tauri-apps/plugin-deep-link");

        // The link that started the app, if one did.
        const current = await getCurrent();
        if (disposed) return;
        if (current?.length) void handleDeepLink(current[current.length - 1], true);

        const stop = await onOpenUrl((urls) => {
          if (!urls?.length) return;
          // A fresh link overrides an earlier trip back to the sign-in screen.
          sessionStorage.removeItem("manual_navigation");
          void handleDeepLink(urls[urls.length - 1], false);
        });
        if (disposed) stop();
        else unlisten = stop;
      } catch (e) {
        console.error("[DeepLinkListener] setup failed:", e);
      }
    })();

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [router]);

  return null;
}
