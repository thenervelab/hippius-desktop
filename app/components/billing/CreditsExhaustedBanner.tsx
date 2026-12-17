"use client";

import { useCallback } from "react";
import { useAtom } from "jotai";
import { creditsExhaustedAtom } from "@/lib/store/syncAtoms";
import Banner from "@/components/ui/Banner";
import { Button } from "@/components/ui/button";
import { openLinkByKey } from "@/lib/utils/links";

/**
 * Top-of-page banner shown when the sync engine hits an HTTP 402
 * `InsufficientBalance` failure on one or more files.
 *
 * The banner replaces the generic "Sync Failed" toast (which would
 * mis-attribute the failure to a sync engine bug) with a billing-
 * specific CTA: "Top up". It is intentionally dismissible per cycle —
 * the user might be aware of the situation already (e.g. they kicked
 * off a top-up in the Drive web app and don't need a constant reminder).
 *
 * Visibility lifecycle (driven by `useCreditsExhausted` writing to the
 * atom; see that hook for the contract):
 *
 *   - `null`           → banner hidden
 *   - non-null payload → banner shown
 *   - dismiss click    → atom set to `null` (banner hides until the
 *                        next 402 event re-raises it)
 *   - `hcfs_sync_started` for any drive → atom cleared by the hook
 *
 * Design parity with `ConflictsBanner` / `MigrationBanner` —
 * intentionally so: same horizontal toolbar slot, same dismissal
 * affordance, same visual weight.
 */
export default function CreditsExhaustedBanner() {
  const [info, setInfo] = useAtom(creditsExhaustedAtom);

  const handleTopUp = useCallback(() => {
    // Reuse the existing CREDITS link (Drive's Billing with its top-up
    // dialog open). The plan deliberately chose not to introduce new top-up
    // logic in-app: the web app already owns that flow and a stub navigation would duplicate it.
    void openLinkByKey("CREDITS");
  }, []);

  const handleDismiss = useCallback(() => {
    setInfo(null);
  }, [setInfo]);

  if (!info) return null;

  // Cents → dollars for display. Integer math kept upstream so the
  // banner is the only place we cross the lossy boundary. `toFixed(2)`
  // is the right call here because the source is a Number already and
  // the magnitude is small (single-dollar to low-thousands range);
  // arbitrary-precision is unnecessary for display.
  const balance = (info.balanceCents / 100).toFixed(2);
  const required = (info.requiredCents / 100).toFixed(2);
  const fileWord = info.fileCount === 1 ? "file" : "files";

  return (
    <Banner
      tone="warning"
      title="Account balance too low"
      className="mt-2"
      actions={
        <Button variant="primary" size="xs" onClick={handleTopUp}>
          Top up
        </Button>
      }
      onDismiss={handleDismiss}
    >
      {info.fileCount} {fileWord} waiting. This needs ${required} and you have ${balance}.
    </Banner>
  );
}
