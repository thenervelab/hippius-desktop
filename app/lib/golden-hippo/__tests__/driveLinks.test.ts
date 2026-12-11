// "Add an email" opens the Hippius Drive web app's Settings at its sign-in
// methods section, on the Drive for the build's lane.
import { describe, expect, it } from "vitest";

import { GH_SIGN_IN_METHODS_URL } from "@/components/golden-hippo/GoldenHippoAppUi";
import { driveSignInMethodsUrl, driveWebOrigin } from "../driveLinks";

describe("the Drive web app's sign-in methods link", () => {
  it("goes to production Drive from beta and production builds", () => {
    expect(driveSignInMethodsUrl("production")).toBe(
      "https://drive.hippius.com/settings?section=sign-in-methods#sign-in-methods",
    );
    expect(driveWebOrigin("beta")).toBe("https://drive.hippius.com");
  });

  it("goes to the staging Drive from staging builds", () => {
    expect(driveSignInMethodsUrl("staging")).toBe(
      "https://drive.hippicode.com/settings?section=sign-in-methods#sign-in-methods",
    );
  });

  it("is what the gift opens: this build's lane (production when none is baked in)", () => {
    expect(GH_SIGN_IN_METHODS_URL).toBe(driveSignInMethodsUrl("production"));
    expect(GH_SIGN_IN_METHODS_URL).not.toContain("console.hippius.com");
  });
});
