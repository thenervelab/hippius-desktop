"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/app/lib/utils/errorUtils";
import {
  parseOAuthDeepLink,
  rememberProcessedDeepLink,
} from "@/app/lib/auth/deepLinkDedup";

/**
 * For development only: in `pnpm tauri:dev` macOS usually sends
 * `hippiusapp://` links to the installed app, so a browser sign-in never
 * reaches the development one. This form takes the link by hand and handles it
 * as a real one. Turn it on with
 *     NEXT_PUBLIC_DEV_OAUTH_INJECTOR=1 pnpm tauri:dev
 * Next.js writes the value in at build time, so release builds never have it.
 */
export const DEV_CALLBACK_FORM_ENABLED =
  process.env.NEXT_PUBLIC_DEV_OAUTH_INJECTOR === "1";

export default function DevCallbackForm() {
  const router = useRouter();
  const [url, setUrl] = useState("");
  const [status, setStatus] = useState<string | null>(null);

  const open = async () => {
    const trimmed = url.trim();
    if (!trimmed) return;
    setStatus("Parsing...");
    try {
      const link = await parseOAuthDeepLink(trimmed);
      if (!link.isCallback || !link.callbackPath) {
        setStatus("Not an OAuth callback URL.");
        return;
      }
      setStatus("Routing to /auth/callback");
      rememberProcessedDeepLink(link.dedupKey);
      router.push(link.callbackPath);
    } catch (error) {
      setStatus(`Error: ${errorMessage(error)}`);
    }
  };

  return (
    <div className="w-full rounded-lg border border-dashed border-drive-border-strong bg-drive-muted p-3">
      <p className="mb-2 text-body-04 text-drive-text">Dev: inject OAuth callback URL</p>
      <p className="mb-2 text-body-04 text-drive-text-muted">
        Paste the <code>hippiusapp://auth/callback?...</code> URL.
      </p>
      <textarea
        aria-label="OAuth callback URL"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        placeholder="hippiusapp://auth/callback?code=...&state=..."
        className="mb-2 h-20 w-full rounded-md border border-drive-border bg-drive-surface p-2 font-mono text-[11px] text-drive-text"
      />
      <div className="flex items-center justify-between gap-2">
        <Button type="button" variant="primary" size="mini" onClick={open}>
          Inject
        </Button>
        {status && <span className="text-body-04 text-drive-text-muted">{status}</span>}
      </div>
    </div>
  );
}
