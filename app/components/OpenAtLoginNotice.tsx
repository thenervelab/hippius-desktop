"use client";

import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useRouter } from "next/navigation";
import { useSetAtom } from "jotai";
import { toast } from "sonner";

import { settingSpotlightAtom } from "@/components/page-sections/settings/search/settingsSearchState";

export const OPEN_AT_LOGIN_NOTICE_TITLE = "Hippius now opens at login";
export const OPEN_AT_LOGIN_NOTICE_LINE = "Your files keep syncing after a restart.";

/** Stable id, so a re-mount never stacks a second copy. */
const NOTICE_ID = "open-at-login-turned-on";

/**
 * Says once, on a computer that used Hippius before this version, that Open
 * at login was turned on for it, with the way to change it. Rust decides
 * whether it is owed and hands it out once (`take_open_at_login_notice`); a
 * new install never gets it.
 *
 * Renders nothing. Mounted in the signed-in layout, so it waits until someone
 * is signed in and past the tour.
 */
export default function OpenAtLoginNotice() {
  const router = useRouter();
  const setSpotlight = useSetAtom(settingSpotlightAtom);

  useEffect(() => {
    // Not dropped on cleanup: Rust hands the notice out once, so an answer
    // that arrives after a re-mount is the only one there will be. The
    // stable id keeps it from showing twice.
    void invoke<boolean>("take_open_at_login_notice")
      .then((owed) => {
        if (!owed) return;
        toast(OPEN_AT_LOGIN_NOTICE_TITLE, {
          id: NOTICE_ID,
          description: OPEN_AT_LOGIN_NOTICE_LINE,
          duration: 12_000,
          action: {
            label: "Settings",
            onClick: () => {
              setSpotlight({ id: "open-at-login", at: Date.now() });
              router.push("/settings?section=general");
            },
          },
        });
      })
      .catch(() => {
        // An older backend without the command: nothing is owed.
      });
    // The router and the setter are stable: this runs once per mount.
  }, [router, setSpotlight]);

  return null;
}
