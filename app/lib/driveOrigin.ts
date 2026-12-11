/**
 * The Drive web app (`hippius-drive`), where the app sends people for what it
 * does not do itself: billing, top ups, referral sign ups. Share and invite
 * links are minted in Rust with the same origin (`shares::commands::
 * drive_base_url`, from `ReleaseChannel::drive_origin`).
 *
 * The origin follows the compile-time channel, like Rust: staging builds use
 * the staging deployment, every public lane production Drive. Both talk to the
 * same API, so the same account signs in on either.
 */

import { BUILD_CHANNEL, type BuildChannel } from "@/app/lib/buildChannel";

export const PRODUCTION_DRIVE_ORIGIN = "https://drive.hippius.com";
export const STAGING_DRIVE_ORIGIN = "https://drive.hippicode.com";

/** The Drive web app for `channel`, with no trailing `/`. */
export function driveOriginFor(channel: BuildChannel): string {
  return channel === "staging" ? STAGING_DRIVE_ORIGIN : PRODUCTION_DRIVE_ORIGIN;
}

/** The Drive web app this build sends people to. */
export const DRIVE_ORIGIN: string = driveOriginFor(BUILD_CHANNEL);

/** Drive's Billing page: the plan, the account balance, auto reload. */
export const DRIVE_BILLING_URL = `${DRIVE_ORIGIN}/billing`;

/** Drive's Billing page with its top-up dialog open. */
export const DRIVE_TOP_UP_URL = `${DRIVE_BILLING_URL}?addCredits=true`;

/**
 * A referral link: Drive's sign-in page with the code as `ref`, the name the
 * backend documents and Drive's own referral links use. Drive still reads the
 * older `referral_code` too.
 */
export const DRIVE_REFERRAL_LINK_PREFIX = `${DRIVE_ORIGIN}/login?ref=`;
