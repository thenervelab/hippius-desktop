"use client";

import { Suspense, useEffect } from "react";
import { PortalToaster } from "@/app/components/ui/PortalToaster";
import NextTopLoader from "nextjs-toploader";
import Providers from "@/components/providers";
import { AppThemeProvider, useAppTheme } from "@/app/lib/theme-context";
import { WalletAuthProvider } from "@/app/lib/wallet-auth-context";
import PreAuthProvider from "@/app/components/auth/PreAuthProvider";
import PageLoader from "@/app/components/PageLoader";
import { APP_GROUND_CLASS } from "@/app/components/shell/appGround";
import { NavigationLoaderProvider } from "@/app/lib/hooks/useNavigationLoader";
import UpdateChecker from "@/components/updater/UpdateChecker";
import TrayNavigationListener from "@/app/components/tray/TrayNavigationListener";
import DeepLinkListener from "@/app/components/auth/DeepLinkListener";
import TranslocationGuard from "@/app/components/TranslocationGuard";
import FinderExtensionGuard from "@/app/components/FinderExtensionGuard";
import ZoomController from "@/app/components/ZoomController";
import SettingsShortcut from "@/app/components/SettingsShortcut";
import { IdleWebviewReload } from "@/app/lib/hooks/useIdleWebviewReload";
import SplashWrapper from "./splash-screen-v2";
import { resetMainWindowCaptureProtection } from "@/app/lib/hooks/useMainWindowCaptureProtection";

/**
 * Toaster that follows the user's resolved theme rather than the OS
 * (`theme="system"` reads prefers-color-scheme directly, which diverges
 * when the user forces Light/Dark in settings). The toast's own look is the
 * `drive-toast` tokens in `PortalToaster`; passing the resolved theme keeps
 * sonner's own data-theme defaults (close button) in agreement. Must render
 * inside the Jotai provider tree.
 */
function ThemedToaster() {
  const { resolvedTheme } = useAppTheme();

  return <PortalToaster theme={resolvedTheme} />;
}

/**
 * The main window's provider tree: auth, the updater, the splash, the tray
 * navigation listener and the toaster. Loaded by `AppShell` through
 * `next/dynamic` so the popover and capture windows, which never render it,
 * do not download or parse polkadot, react-query or framer-motion.
 */
export default function FullAppShell({ children }: { children: React.ReactNode }) {
  // A reload skips the old page's cleanup: the first call from this page load
  // drops whatever capture protection the old page left on. This reset makes
  // sure that call happens even when nothing on the new page reveals a
  // secret. It removes only its own holder, so a reveal surface whose effect
  // ran first (child effects run before this one) stays protected.
  useEffect(() => {
    void resetMainWindowCaptureProtection();
  }, []);
  return (
    <Providers>
      <AppThemeProvider>
        <WalletAuthProvider>
          <UpdateChecker>
            <PreAuthProvider>
              <NextTopLoader color="#3167DD" showSpinner={false} />
              <NavigationLoaderProvider>
                <TrayNavigationListener />
                {/* Global so an OAuth callback is handled on ANY route,
                 *  not only while the login page is mounted (audit M-3). */}
                <DeepLinkListener />
                <TranslocationGuard />
                <FinderExtensionGuard />
                <ZoomController />
                <SettingsShortcut />
                <IdleWebviewReload />
                <SplashWrapper preventClose={false}>
                  <Suspense fallback={<PageLoader ringFill="once" />}>
                    {/* A page may draw nothing for a moment (a redirect):
                        what shows then is the app's ground, not the body. */}
                    <div className={`flex h-screen min-h-screen ${APP_GROUND_CLASS}`}>
                      {children}
                    </div>
                  </Suspense>
                </SplashWrapper>

                <ThemedToaster />
              </NavigationLoaderProvider>
            </PreAuthProvider>
          </UpdateChecker>
        </WalletAuthProvider>
      </AppThemeProvider>
    </Providers>
  );
}
