import { beforeEach, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";

const nav = vi.hoisted(() => ({ pathname: "/", search: "" }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(nav.search),
}));

import SettingsReturnTracker from "../SettingsReturnTracker";
import { pageBeforeSettings } from "@/app/lib/settings/settingsReturn";

beforeEach(() => window.sessionStorage.clear());

it("notes each page as it is shown, and keeps it through Settings", () => {
  const { rerender } = render(<SettingsReturnTracker />);
  const go = (pathname: string, search = "") => {
    nav.pathname = pathname;
    nav.search = search;
    rerender(<SettingsReturnTracker />);
  };

  go("/shared-drives", "openLabel=Docs");
  expect(pageBeforeSettings()).toBe("/shared-drives?openLabel=Docs");
  // The page drops its query once it has used it.
  go("/files");
  go("/settings");
  go("/settings", "section=security");
  expect(pageBeforeSettings()).toBe("/files");
});
