import React from "react";
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import {
  DriveIndexerBanner,
  pickIndexerBannerError,
  STATS_UNAVAILABLE,
} from "../driveIndexerStatus";

const SESSION_REJECTED = {
  kind: "SessionRejected",
  message: "Your session has expired. Sign in again to load this.",
};
const KEYCHAIN_UNAVAILABLE = {
  kind: "KeychainUnavailable",
  message: "Your system keychain is locked. Unlock it and try again.",
};
const API_502 = { kind: "Api", message: "API error (HTTP 502): bad gateway" };
const BOOT_GAP = { kind: "Auth", message: "Authentication error: No active account set" };

describe("Files page indexer banner", () => {
  it("names a rejected session in the banner", () => {
    render(<DriveIndexerBanner error={pickIndexerBannerError(SESSION_REJECTED, null)} />);
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Couldn't load storage metrics");
    expect(alert).toHaveTextContent(SESSION_REJECTED.message);
  });

  it("falls through to the storage overview's error", () => {
    expect(pickIndexerBannerError(API_502, KEYCHAIN_UNAVAILABLE)).toBe(KEYCHAIN_UNAVAILABLE);
  });

  it("shows no banner for failures the user cannot act on", () => {
    expect(pickIndexerBannerError(API_502, BOOT_GAP)).toBeNull();
    expect(pickIndexerBannerError(null, undefined)).toBeNull();
    const { container } = render(<DriveIndexerBanner error={null} />);
    expect(container).toBeEmptyDOMElement();
  });
});

// DriveContainer is too large to mount here; pin that it uses the helpers
// above for the header stats and the banner rather than a "0 B" fallback.
describe("DriveContainer wiring", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const source = readFileSync(join(here, "../DriveContainer.tsx"), "utf8");

  it("blanks the header stats only on a real indexer failure", () => {
    expect(source).toContain(
      "const driveStatsFailed = isLoadError(isDriveStatsError, driveStatsError);",
    );
    // Both the size and the count fall back to the placeholder.
    expect(source.match(/if \(driveStatsFailed\) \{\s*return STATS_UNAVAILABLE;/g)).toHaveLength(2);
    expect(STATS_UNAVAILABLE).toBe("—");
  });

  it("renders the banner from both indexer queries", () => {
    expect(source).toMatch(
      /pickIndexerBannerError\(\s*driveStatsError,\s*storageOverviewError,?\s*\)/,
    );
    expect(source).toContain("<DriveIndexerBanner error={indexerBannerError} />");
  });
});
