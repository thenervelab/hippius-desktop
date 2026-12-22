import { Icons } from "@/components/ui";
import {
  Camera,
  Cloud,
  CreditCard,
  MessagesSquare,
  Settings2,
  Share2Icon,
  Star,
  Trash2,
  Users,
} from "lucide-react";
import {
  REFERRALS_FEATURE_ENABLED,
  SHARED_DRIVES_ENABLED,
} from "@/app/lib/featureFlags";
import { BILLING_ROUTE, STARRED_ROUTE, TRASH_ROUTE } from "@/app/lib/routes";

export interface SubMenuItemData {
  label: string;
  path: string;
  icon?: React.ReactNode;
  comingSoon?: boolean;
}

export interface NavItemData {
  label: string;
  path: string;
  icon: React.ReactNode;
  /**
   * Drawn instead of `icon` while this is the page you are on: My Drive's
   * cloud and Starred's star, filled. Only for an icon that is one closed
   * shape, as a fill hides the lines in others.
   */
  activeIcon?: React.ReactNode;
  isActive?: boolean;
  /** Other routes that keep this item selected (Shared stays on for the links page). */
  alsoActiveOn?: string[];
  comingSoon?: boolean;
  subMenuItems?: SubMenuItemData[];
  // When true, `path` is a full external URL opened in the user's system
  // browser via the Tauri opener plugin instead of being navigated to with
  // the in-app router. Mirrors hippius-web's `newTab` flag.
  external?: boolean;
  // Capability gate consulted by the sidebar before rendering this
  // item. `"shares"` hides the entry until the connected hcfs-server
  // advertises `shares: true` (see `shareFeatureEnabledAtom`); `"referrals"` hides it
  // while `REFERRALS_FEATURE_ENABLED` is off; `"chat"` hides it until Rust's
  // `chat_get_config` reports `enabled: true` (see `chatEnabledAtom`);
  // `"capture"` hides it unless the caller says capture is on for this
  // computer (`SCREEN_CAPTURE_ENABLED` and Rust's `capture_support`);
  // `"sharedDrives"` hides it while `SHARED_DRIVES_ENABLED` is off;
  // `"trash"` hides it until the server advertises `drive_trash: true`
  // (see `driveTrashEnabledAtom`).
  // Adding a new gate is one entry here plus one branch in
  // `filterNavSections`.
  featureFlag?: "shares" | "referrals" | "chat" | "capture" | "sharedDrives" | "trash";
}

export interface NavSection {
  key: string;
  // The section's title. Left out, the section draws no heading: Overview
  // stands on its own, as in the console's sidebar.
  label?: string;
  items: NavItemData[];
}

const ICON_CLASS = "size-[18px]";
/** On the icons' 24px grid, the 1.5px line the design has at 18px. */
const ICON_STROKE = 2;

// The product first, then your account: one logic for this sidebar and the
// Drive web app's, with the same names. Help is the top bar's "?" menu.
export const navSections: NavSection[] = [
  {
    // The groups follow the Drive web app: Essentials, Files, Account, then
    // the apps beside Drive. Overview and My Drive are the two places
    // everyone starts.
    key: "essentials",
    label: "ESSENTIALS",
    items: [
      {
        label: "Overview",
        path: "/",
        icon: <Icons.Home className={ICON_CLASS} />,
        isActive: true,
      },
      {
        // "My" only because Shared exists beside it.
        label: "My Drive",
        path: "/files",
        // Drive's own mark on hippius.com, and the Drive web app's My Drive.
        icon: <Cloud className={ICON_CLASS} strokeWidth={ICON_STROKE} />,
        activeIcon: <Cloud className={ICON_CLASS} strokeWidth={ICON_STROKE} fill="currentColor" />,
      },
    ],
  },
  {
    // A section title, not a collapsible menu: a Drive submenu would turn
    // Drive into a toggle.
    key: "files",
    label: "FILES",
    items: [
      // Right under My Drive, as the console orders them: the drives shared
      // with this account and the ones it shared, in one place. Its own row
      // for the same reason Captures is one.
      {
        label: "Shared",
        path: "/shared-drives",
        alsoActiveOn: ["/shares"],
        icon: <Users className={ICON_CLASS} strokeWidth={ICON_STROKE} />,
        featureFlag: "sharedDrives",
      },
      // Right under Shared, as on the Drive web app. Its own row: every
      // capture is a file in a drive, so this reads as a view of Drive.
      {
        label: "Captures",
        path: "/captures",
        icon: <Camera className={ICON_CLASS} strokeWidth={ICON_STROKE} />,
        featureFlag: "capture",
      },
      // What this account starred, in every drive. Ungated: the page itself
      // says so when the server has no Starred yet.
      {
        label: "Starred",
        path: STARRED_ROUTE,
        icon: <Star className={ICON_CLASS} strokeWidth={ICON_STROKE} />,
        // Filled on its own page, as a starred item's mark is.
        activeIcon: <Star className={ICON_CLASS} strokeWidth={ICON_STROKE} fill="currentColor" />,
      },
      // Last under Drive: where deleted items wait 30 days (the server's
      // retention) before they are deleted forever.
      {
        label: "Trash",
        path: TRASH_ROUTE,
        icon: <Trash2 className={ICON_CLASS} strokeWidth={ICON_STROKE} />,
        featureFlag: "trash",
      },
    ],
  },
  // The "Confidential Computing" group and its single Virtual Machines child
  // were removed on 2026-09-08: the group's only child is gated off by
  // VM_FEATURE_ENABLED, so it advertised a page that redirects. Restoring VM
  // when the flag flips means a plain item after DRIVE, named as in the
  // console (Confidential Compute > Virtual Machines) — not a wrapper group
  // around one gated child, which is what collapsed into a link to a 404.
  // The /vm routes and their redirect are untouched.
  {
    key: "account",
    label: "ACCOUNT",
    items: [
      // Money first, then people, then referrals. One entry for plans and
      // billing, named as in the console, that opens its own page under this
      // sidebar (`/billing`), where the plan catalogue, the subscription and
      // the credit balance all live. It is not in Settings, so it is not
      // offered twice; Settings redirects an old `?section=billing` here and
      // /drive-plans still resolves for deep links.
      {
        label: "Storage & Plan",
        path: BILLING_ROUTE,
        icon: <CreditCard className={ICON_CLASS} strokeWidth={ICON_STROKE} />,
      },
      {
        label: "Referrals",
        path: "/referrals",
        icon: <Share2Icon className={ICON_CLASS} strokeWidth={ICON_STROKE} />,
        featureFlag: "referrals",
      },
      // Last under Account, as in the Drive web app. Help and the docs are
      // the top bar's "?" menu (`top-bar/HelpMenu.tsx`).
      {
        label: "Settings",
        path: "/settings",
        icon: <Settings2 className={ICON_CLASS} strokeWidth={ICON_STROKE} />,
      },
    ],
  },
  {
    // Apps that sit beside Drive. Virtual Machines joins this group when
    // VM_FEATURE_ENABLED flips on (the /vm routes redirect until then).
    key: "apps",
    label: "APPS",
    items: [
      {
        label: "Chat",
        path: "/chat",
        icon: <MessagesSquare className={ICON_CLASS} strokeWidth={ICON_STROKE} />,
        featureFlag: "chat",
      },
    ],
  },
];

/**
 * Resolve which nav sections/items are visible for the current gates.
 *
 * Pure so the gating rules are unit-testable: `shares` is a runtime server
 * capability (passed in by the sidebar from `shareFeatureEnabledAtom`) and
 * `chat` is the runtime answer of Rust's `chat_get_config` (from
 * `chatEnabledAtom`; defaults to hidden until known), `referrals` is the
 * build-time `REFERRALS_FEATURE_ENABLED` flag (defaulted here so callers
 * don't re-import it), and `capture` is the capture flag AND Rust's support for
 * this computer (`useCaptureAvailability`), hidden unless said to be on: the
 * flag alone is true in production on platforms that cannot capture. Sections whose items are all filtered out are dropped
 * entirely so no orphaned heading renders.
 */
export function filterNavSections(
  sections: NavSection[],
  gates: {
    shareEnabled: boolean;
    chatEnabled?: boolean;
    referralsEnabled?: boolean;
    captureEnabled?: boolean;
    sharedDrivesEnabled?: boolean;
    trashEnabled?: boolean;
  },
): NavSection[] {
  const sharedDrivesEnabled = gates.sharedDrivesEnabled ?? SHARED_DRIVES_ENABLED;
  const referralsEnabled =
    gates.referralsEnabled ?? REFERRALS_FEATURE_ENABLED;
  const captureEnabled = gates.captureEnabled === true;
  return sections
    .map((section) => ({
      ...section,
      items: section.items.filter((item) => {
        if (item.featureFlag === "shares") return gates.shareEnabled;
        if (item.featureFlag === "referrals") return referralsEnabled;
        if (item.featureFlag === "chat") return gates.chatEnabled === true;
        if (item.featureFlag === "capture") return captureEnabled;
        if (item.featureFlag === "sharedDrives") return sharedDrivesEnabled;
        if (item.featureFlag === "trash") return gates.trashEnabled === true;
        return true;
      }),
    }))
    .filter((section) => section.items.length > 0);
}

/**
 * Whether a nav item looks selected on `pathname`.
 *
 * Only the most specific entry is active: when one of its sub-items matches,
 * the parent is not (the sub-item still opens its submenu inside NavItem).
 * Home ("/") matches only itself; any other item matches its own path, the
 * routes in `alsoActiveOn`, and anything below them.
 */
export function isNavItemActive(
  item: Pick<NavItemData, "path" | "alsoActiveOn" | "subMenuItems">,
  pathname: string,
): boolean {
  const under = (p: string) => pathname === p || pathname.startsWith(p + "/");
  const hasActiveChild = item.subMenuItems?.some((sub) => under(sub.path)) ?? false;
  if (hasActiveChild) return false;
  if (item.path === "/") return pathname === "/";
  return [item.path, ...(item.alsoActiveOn ?? [])].some(under);
}
