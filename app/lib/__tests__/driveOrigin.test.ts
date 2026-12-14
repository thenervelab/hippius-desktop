import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("@/components/updater/checkForUpdates", () => ({ checkForUpdates: vi.fn() }));

import {
  DRIVE_BILLING_URL,
  DRIVE_ORIGIN,
  DRIVE_REFERRAL_LINK_PREFIX,
  DRIVE_TOP_UP_URL,
  PRODUCTION_DRIVE_ORIGIN,
  STAGING_DRIVE_ORIGIN,
  driveOriginFor,
} from "@/app/lib/driveOrigin";
import { APP_LINKS } from "@/app/lib/utils/links";
import { REFERRAL_CODE_CONFIG } from "@/app/lib/config";
import { DRIVE_CHECKOUT_RETURN_URL } from "@/app/lib/hooks/api/useDriveSubscription";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "../../..");
const read = (rel: string) => readFileSync(join(repo, rel), "utf8");

describe("driveOriginFor", () => {
  it("sends staging builds to the staging Drive and every public lane to production Drive", () => {
    expect(driveOriginFor("production")).toBe("https://drive.hippius.com");
    expect(driveOriginFor("beta")).toBe("https://drive.hippius.com");
    expect(driveOriginFor("staging")).toBe("https://drive.hippicode.com");
  });

  // Rust mints share and invite links and runs sign-in with its own copy of
  // these origins (`ReleaseChannel::drive_origin`). There is no codegen across
  // the boundary, so a second spelling here would send billing to one host
  // and links to another.
  it("agrees with Rust's per-channel origins", () => {
    const rust = read("src-tauri/src/release_channel.rs");
    expect(rust).toContain(`PRODUCTION_DRIVE_ORIGIN: &str = "${PRODUCTION_DRIVE_ORIGIN}"`);
    expect(rust).toContain(`STAGING_DRIVE_ORIGIN: &str = "${STAGING_DRIVE_ORIGIN}"`);
  });
});

/**
 * Vitest runs as production (no RELEASE_CHANNEL), so these are the links a
 * production build opens. Each is a route the Drive web app serves.
 */
describe("links the app opens", () => {
  it("are all on Drive, never the console", () => {
    const links = [
      APP_LINKS.BILLING,
      APP_LINKS.CREDITS,
      APP_LINKS.PLANS,
      REFERRAL_CODE_CONFIG.link,
      DRIVE_CHECKOUT_RETURN_URL,
    ];
    for (const link of links) {
      expect(link.startsWith(`${DRIVE_ORIGIN}/`)).toBe(true);
      expect(link).not.toContain("console");
    }
  });

  it("use Drive's routes: Billing, Billing with Top up open, and sign-in with ?ref=", () => {
    expect(DRIVE_BILLING_URL).toBe("https://drive.hippius.com/billing");
    expect(DRIVE_TOP_UP_URL).toBe("https://drive.hippius.com/billing?addCredits=true");
    expect(DRIVE_REFERRAL_LINK_PREFIX).toBe("https://drive.hippius.com/login?ref=");
    expect(APP_LINKS.BILLING).toBe(DRIVE_BILLING_URL);
    expect(APP_LINKS.CREDITS).toBe(DRIVE_TOP_UP_URL);
    // Drive's Billing page holds the plans; it has no separate plans page.
    expect(APP_LINKS.PLANS).toBe(DRIVE_BILLING_URL);
    expect(DRIVE_CHECKOUT_RETURN_URL).toBe(DRIVE_BILLING_URL);
  });
});
