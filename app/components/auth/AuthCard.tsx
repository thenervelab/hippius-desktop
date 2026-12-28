import type { ReactNode } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";

import { HippiusFlatLogo } from "@/components/ui/icons";
import { cn } from "@/lib/utils";

const TERMS_URL = "https://hippius.com/terms-and-conditions";
const PRIVACY_URL = "https://hippius.com/privacy-policy";

/** The blue tile with the white mark, as in the app's title band. */
export function BrandTile({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-6 shrink-0 items-center justify-center rounded-md bg-drive-accent text-drive-on-accent [&>svg]:h-[58%] [&>svg]:w-2/3",
        className,
      )}
    >
      <HippiusFlatLogo />
    </span>
  );
}

/**
 * The card of every sign-in screen, as on Drive web: a thick hairline frame,
 * the mark, a title with at most one line under it, then the working part.
 */
export function AuthCard({
  title,
  description,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section className="flex w-full max-w-[454px] flex-col gap-6 overflow-hidden rounded-card border-[7px] border-drive-border bg-drive-overlay px-5 pb-5 pt-8">
      <header className="flex flex-col items-center gap-5 text-center">
        <BrandTile className="size-8 rounded-lg" />
        <div className="flex w-full flex-col gap-2">
          <h1 className="break-words text-title text-drive-text">{title}</h1>
          {description ? (
            <p className="break-words text-body-03 text-drive-text-muted">
              {description}
            </p>
          ) : null}
        </div>
      </header>
      {children}
    </section>
  );
}

function LegalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={() => openUrl(href)}
      className="rounded font-semibold text-drive-accent-link underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40"
    >
      {children}
    </button>
  );
}

/** The terms and the app's version, at the foot of a sign-in card. */
export function AuthLegal({ version }: { version?: string }) {
  return (
    <div className="flex flex-col gap-2 text-center text-body-04 text-drive-text-muted">
      <p>
        By continuing you agree to our
        <br />
        <LegalLink href={TERMS_URL}>Terms and Conditions</LegalLink> and{" "}
        <LegalLink href={PRIVACY_URL}>Privacy Policy</LegalLink>
      </p>
      {version === undefined ? null : <p>Version {version}</p>}
    </div>
  );
}
