import { describe, expect, it } from "vitest";
import {
  LINK_NEEDS_PASSWORD,
  WHOLE_LINK_NOTE,
  linkCopiedToast,
} from "@/components/page-sections/shares/insights/panelLinkMedia";

describe("linkCopiedToast", () => {
  it("says to share the whole link when the key rides after #", () => {
    expect(linkCopiedToast("https://drive.hippius.com/s/tok#k=KEY")).toEqual({ description: WHOLE_LINK_NOTE });
  });

  it("says nothing more for a link with no key after #", () => {
    expect(linkCopiedToast("https://drive.hippius.com/s/tok")).toBeUndefined();
    expect(linkCopiedToast("https://drive.hippius.com/s/tok#")).toBeUndefined();
  });

  it("puts the password first for a password link", () => {
    expect(linkCopiedToast("https://drive.hippius.com/s/tok#k=KEY", true)).toEqual({
      description: LINK_NEEDS_PASSWORD,
    });
  });
});
