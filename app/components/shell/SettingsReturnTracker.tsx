"use client";

import { useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { rememberPageBeforeSettings } from "@/app/lib/settings/settingsReturn";

/**
 * Notes each page as it is shown, with its query (an open shared drive, an
 * open link), so Back in Settings can return to it however Settings was
 * opened. Settings itself is never noted. Draws nothing. Reads the search
 * params, so it needs a Suspense boundary in a static export.
 */
export default function SettingsReturnTracker() {
  const pathname = usePathname();
  const search = useSearchParams().toString();

  useEffect(() => {
    rememberPageBeforeSettings(search ? `${pathname}?${search}` : pathname);
  }, [pathname, search]);

  return null;
}
