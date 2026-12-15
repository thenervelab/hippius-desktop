import type { StorageOverview } from "@/app/lib/hooks/api/useStorageOverview";

/** A healthy subscribed account; tests override what they are about. */
export function overviewFixture(over: Partial<StorageOverview> = {}): StorageOverview {
  return {
    usedBytes: 2_400_000_000,
    totalBytes: 10_000_000_000,
    percent: 24,
    source: "subscription",
    plan: {
      name: "Plus",
      code: "plus",
      amount: 7,
      interval: "month",
      storageBytes: 10_000_000_000,
      storageDisplay: "10 GB",
      funding: "card",
      renewsInDays: null,
    },
    creditsHip: null,
    freeTierEntitled: true,
    usedPending: false,
    usedDisplay: "2.4 GB",
    totalDisplay: "10 GB",
    freeDisplay: "7.6 GB",
    overDisplay: null,
    planAction: "none",
    canShareDrives: true,
    ...over,
  };
}
