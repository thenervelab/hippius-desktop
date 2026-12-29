// A billing notification opens Storage & Plan in the app. Older rows carry
// the word "BILLING" instead of a path; they used to open the web.

import { describe, it, expect, vi } from "vitest";
import type React from "react";
import type { AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";

const openUrl = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl }));
vi.mock("@/components/updater/checkForUpdates", () => ({ checkForUpdates: vi.fn() }));

import { handleButtonLink } from "@/app/lib/utils/links";

describe("a billing notification's link", () => {
  it("opens Storage & Plan in the app, not the web", () => {
    const router = { push: vi.fn() } as unknown as AppRouterInstance;
    const event = { preventDefault: vi.fn(), stopPropagation: vi.fn() } as unknown as React.MouseEvent;
    handleButtonLink(event, "BILLING", router);
    expect(router.push).toHaveBeenCalledWith("/billing");
    expect(openUrl).not.toHaveBeenCalled();
  });
});
