import { describe, expect, it } from "vitest";

import { sourceBuckets } from "../sourceBuckets";

const NONE = {
  desktop: 0, desktop_bytes: 0,
  console: 0, console_bytes: 0,
  mobile: 0, mobile_bytes: 0,
  other: 0, other_bytes: 0,
};

describe("sourceBuckets", () => {
  it("keeps the server's order, Other last, and adds the files up", () => {
    const { buckets, files } = sourceBuckets({ ...NONE, desktop: 2, mobile: 30, other: 5 });
    expect(buckets.map((b) => [b.key, b.label, b.count])).toEqual([
      ["desktop", "Desktop", 2],
      ["console", "Web", 0],
      ["mobile", "Mobile", 30],
      ["other", "Other", 5],
    ]);
    expect(files).toBe(37);
  });

  it("puts what each app holds in its tooltip, and says what Other is", () => {
    const { buckets } = sourceBuckets({ ...NONE, desktop: 1, desktop_bytes: 2.4e9, other: 1, other_bytes: 1e6 });
    expect(buckets[0].detail).toBe("2.4 GB stored");
    expect(buckets[1].detail).toBeUndefined();
    expect(buckets[3].detail).toBe("1 MB stored. Uploaded before tracking began.");
  });

  it("treats junk from the wire as none", () => {
    const { files } = sourceBuckets({ ...NONE, desktop: -4, mobile: Number.NaN, other: 3 });
    expect(files).toBe(3);
    expect(sourceBuckets(undefined).files).toBe(0);
  });
});
