/**
 * Where the desktop sends a player to add an email: the Hippius Drive web
 * app's Settings, on its sign-in methods section (the Account tab, scrolled
 * to `#sign-in-methods`, the same address Drive's own gift links to). The
 * desktop app has no sign-in methods screen of its own.
 *
 * The Drive web app follows the build's lane like the rest of the app
 * (`buildChannel.ts`): staging builds use the staging Drive, beta and
 * production builds the production one.
 */

import { BUILD_CHANNEL, type BuildChannel } from "@/lib/buildChannel";

const DRIVE_WEB_ORIGINS: Record<BuildChannel, string> = {
  production: "https://drive.hippius.com",
  beta: "https://drive.hippius.com",
  staging: "https://drive.hippicode.com",
};

/** The Hippius Drive web app for a lane. */
export function driveWebOrigin(channel: BuildChannel = BUILD_CHANNEL): string {
  return DRIVE_WEB_ORIGINS[channel];
}

/** Drive's Settings at its sign-in methods section, where an email is added. */
export function driveSignInMethodsUrl(channel: BuildChannel = BUILD_CHANNEL): string {
  return `${driveWebOrigin(channel)}/settings?section=sign-in-methods#sign-in-methods`;
}
