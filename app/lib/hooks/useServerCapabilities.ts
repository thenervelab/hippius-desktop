// Fetch server capabilities once per session and stash them in
// `serverCapabilitiesAtom` so every UI surface that wants to gate on a
// server feature (shares, Trash, moves) reads the same value.
//
// Mounted in the always-on event-listener layer (next to
// `SyncEventLogger`) so it runs as soon as the user has an account
// id, without coupling to any specific page.
//
// A failed fetch is retried until one succeeds. The first call runs while
// the app is still starting, often before the network is ready (a sleep,
// a VPN or relay coming up), and a single failure used to hide Trash, its
// setting and the share surfaces for the whole session even though the
// server has them. The server stays the only judge: nothing is turned on
// until it has answered, and Rust asks it again before every Trash call.

import { useEffect } from "react";
import { useSetAtom } from "jotai";

import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import { getServerCapabilities } from "@/app/lib/tauri/shares";
import { serverCapabilitiesAtom } from "@/app/lib/global-atoms/sharesAtoms";

/** Wait before each retry; the last one repeats until the server answers. */
export const CAPABILITY_RETRY_DELAYS_MS = [2_000, 5_000, 15_000, 30_000, 60_000] as const;

export function useServerCapabilities(): void {
  const { polkadotAddress } = useWalletAuth();
  const setCapabilities = useSetAtom(serverCapabilitiesAtom);

  useEffect(() => {
    if (!polkadotAddress) {
      // On logout, clear so the next login refetches and a UI surface
      // never shows share options against the wrong account.
      setCapabilities(null);
      return;
    }

    let cancelled = false;
    let answered = false;
    let inFlight = false;
    let failures = 0;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const load = async () => {
      if (cancelled || answered || inFlight) return;
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      inFlight = true;
      try {
        const caps = await getServerCapabilities(polkadotAddress);
        if (cancelled) return;
        // One-line trace so a user reporting "I don't see the Share
        // menu item" can paste the console output and we can tell at
        // a glance whether the server advertised the feature or not.
        console.info("[useServerCapabilities] resolved:", caps);
        answered = true;
        setCapabilities(caps);
      } catch (err) {
        if (cancelled) return;
        // Still unknown (`null`), which every gate reads as "hidden": the
        // Rust layer collapses a 404 to "nothing advertised", so this is a
        // transport error, and "hide for now, ask again" is the safe answer.
        // Unknown rather than "all off", so a page waiting on the answer
        // (`/trash`) waits instead of sending the person to the Overview.
        const delay = CAPABILITY_RETRY_DELAYS_MS[Math.min(failures, CAPABILITY_RETRY_DELAYS_MS.length - 1)];
        failures += 1;
        console.warn(`[useServerCapabilities] capability fetch failed; retrying in ${delay / 1000}s:`, err);
        setCapabilities(null);
        retryTimer = setTimeout(() => void load(), delay);
      } finally {
        inFlight = false;
      }
    };

    // Back online, or back to the window after a sleep: ask at once rather
    // than wait for the next retry. Does nothing once the server answered.
    const retryNow = () => void load();
    window.addEventListener("online", retryNow);
    window.addEventListener("focus", retryNow);
    void load();

    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      window.removeEventListener("online", retryNow);
      window.removeEventListener("focus", retryNow);
    };
  }, [polkadotAddress, setCapabilities]);
}
