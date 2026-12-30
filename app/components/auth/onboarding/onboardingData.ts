import {
  ChartColumn,
  Clock,
  Folder,
  FolderCheck,
  Globe,
  HardDrive,
  KeyRound,
  Link,
  Lock,
  Mail,
  Monitor,
  MonitorSmartphone,
  RefreshCw,
  Settings,
  ShieldCheck,
  Smartphone,
  Users,
  Video,
  Camera,
  type LucideIcon,
} from "lucide-react";

export interface OnboardingBadge {
  text: string;
}

export interface OnboardingPill {
  text: string;
  icon: LucideIcon;
  /**
   * Shown only when the account lives on the free tier right now, as Rust
   * decides it (`get_storage_overview`'s `source === "free"`). An access-key
   * account has no free tier (`free_tier_entitled` in
   * billing/storage_overview.rs), so promising it free storage would be false.
   */
  onlyOnFreeTier?: boolean;
}

/**
 * Something a screen draws from the signed-in account rather than from copy:
 * - `captureShortcut`: the saved screenshot shortcut as keycaps, never
 *   hard-coded keys, since the user can change it in Settings.
 * - `accessKeySeedNote`: the recovery seed reminder, for access-key accounts
 *   only. Google, Apple and GitHub accounts never see a seed.
 * - `firstFolder`: the Hippius Drive folder a new account is given, for an
 *   account with no drive yet only (Rust's `first_folder_offer`).
 */
export type OnboardingExtra = "captureShortcut" | "accessKeySeedNote" | "firstFolder";

export interface OnboardingScreen {
  id: number;
  /**
   * Leaves the tour when Rust says this computer cannot capture
   * (`capture_support`), so it never describes a feature that is not here.
   */
  needsCapture?: boolean;
  badges: OnboardingBadge[];
  heading: string;
  subtitle: string;
  /**
   * The subtitle for an access-key account, where `subtitle` describes
   * something it does not have yet (an unlock password).
   */
  accessKeySubtitle?: string;
  featureLink: string;
  featureIcon: LucideIcon;
  /** One row of equal cells, so no pill is ever left alone on a line. */
  pills: OnboardingPill[];
  extra?: OnboardingExtra;
  previewImage: string;
  previewImageDark?: string;
  /** Left offset of the preview container (default "10%"). Use to align images that have no built-in left padding. */
  previewLeft?: string;
  nextLabel: string;
}

/**
 * Each screen is about one thing the desktop app does best: privacy, folder
 * sync, capture, sharing, then one security step. There is no body paragraph:
 * the heading, subtitle and feature line carry the message and the preview
 * shows the rest. Plans stay one click away in the app, under Storage & Plan,
 * so the tour has no billing screen; plans are billed monthly and the copy
 * never offers another term.
 */
export const ONBOARDING_SCREENS: OnboardingScreen[] = [
  {
    id: 1,
    badges: [{ text: "Get started" }],
    heading: "A drive that can't read your files",
    subtitle:
      "Encrypted on your device before it leaves. Stored across a distributed network.",
    featureLink: "Only you hold the keys",
    featureIcon: Lock,
    pills: [
      { text: "Encrypted end to end", icon: ShieldCheck },
      { text: "Desktop, web and mobile", icon: MonitorSmartphone },
      { text: "Free 10 GB to start", icon: HardDrive, onlyOnFreeTier: true },
    ],
    previewImage: "/assets/onboarding/welcome.webp",
    previewImageDark: "/assets/onboarding/welcome-dark.webp",
    previewLeft: "0%",
    nextLabel: "Get started",
  },
  {
    id: 2,
    badges: [{ text: "Sync" }],
    heading: "Pick a folder. It's backed up.",
    subtitle:
      "Everything in a folder you sync goes to your drive and your other devices.",
    featureLink: "Works like the folders you already use",
    featureIcon: Folder,
    pills: [
      { text: "Automatic sync", icon: RefreshCw },
      { text: "Choose which folders", icon: FolderCheck },
      { text: "Available offline", icon: HardDrive },
    ],
    extra: "firstFolder",
    previewImage: "/assets/onboarding/sync.webp",
    previewImageDark: "/assets/onboarding/sync-dark.webp",
    previewLeft: "0%",
    nextLabel: "Next",
  },
  {
    id: 3,
    needsCapture: true,
    badges: [{ text: "Capture" }],
    heading: "Record your screen. Share the link.",
    subtitle:
      "Take a screenshot or a recording with a shortcut. The link is ready the moment you stop.",
    featureLink: "Shortcuts you can change in Settings",
    featureIcon: Settings,
    pills: [
      { text: "Screen recording", icon: Video },
      { text: "Screenshots", icon: Camera },
      { text: "Instant link", icon: Link },
    ],
    extra: "captureShortcut",
    previewImage: "/assets/onboarding/capture.webp",
    previewImageDark: "/assets/onboarding/capture-dark.webp",
    previewLeft: "0%",
    nextLabel: "Next",
  },
  {
    id: 4,
    badges: [{ text: "Sharing" }],
    heading: "Share it your way.",
    // Email, NDA and insights depend on the plan; nothing here calls them
    // free.
    subtitle:
      "Set an expiry or a password, ask for an email or an NDA, and see who opened it.",
    featureLink: "Insights show every view",
    featureIcon: ChartColumn,
    pills: [
      { text: "Expiry and password", icon: Clock },
      { text: "Email and NDA", icon: Mail },
      { text: "Insights", icon: ChartColumn },
      { text: "Shared drives", icon: Users },
    ],
    previewImage: "/assets/onboarding/sharing.webp",
    previewImageDark: "/assets/onboarding/sharing-dark.webp",
    previewLeft: "0%",
    nextLabel: "Next",
  },
  {
    id: 5,
    badges: [{ text: "Security" }],
    // The mobile app opens the same server-sealed seed with this password,
    // so it is named with desktop and the web. Files are keyed from the
    // recovery seed, never from the password, so the copy says the password
    // OPENS them and never that it encrypts them.
    heading: "One password opens your files everywhere.",
    subtitle:
      "Your unlock password works on desktop, web and the mobile app. Keep it safe: we can't reset it for you.",
    // An access-key account has no unlock password until it sets one.
    accessKeySubtitle:
      "Set one in Settings, under Security, and it works on desktop, web and the mobile app.",
    featureLink: "Same password on every device",
    featureIcon: KeyRound,
    pills: [
      { text: "Desktop", icon: Monitor },
      { text: "Web", icon: Globe },
      { text: "Mobile", icon: Smartphone },
    ],
    extra: "accessKeySeedNote",
    previewImage: "/assets/onboarding/security.webp",
    previewImageDark: "/assets/onboarding/security-dark.webp",
    previewLeft: "0%",
    nextLabel: "Start using Hippius",
  },
];

/** What the tour needs to know about this account and computer, all decided in Rust. */
export interface OnboardingFacts {
  /** `capture_support.supported`; null until Rust answers. */
  captureSupported: boolean | null;
  /**
   * `get_storage_overview`'s `source`: `undefined` while it loads, `null`
   * when it failed.
   */
  storageSource: "subscription" | "free" | "none" | null | undefined;
}

/**
 * The screens this account sees. The capture screen stays while Rust has not
 * answered (it answers within moments of mount, long before screen 3) and
 * leaves only on a definite no.
 */
export function visibleScreens(
  screens: OnboardingScreen[],
  facts: Pick<OnboardingFacts, "captureSupported">,
): OnboardingScreen[] {
  return screens.filter((s) => !s.needsCapture || facts.captureSupported !== false);
}

/** A cell of the pill row: a pill, or a placeholder while its fact loads. */
export type PillSlot =
  | { kind: "pill"; pill: OnboardingPill }
  | { kind: "pending"; key: string };

/**
 * The cells a screen's pill row draws. A free-tier pill needs Rust's definite
 * "free": while the overview loads its cell is a placeholder, so the row does
 * not grow a column under the reader, and on any other answer (an access-key
 * account, a paid plan, a failed read) it is left out rather than promise
 * storage the account may not have.
 */
export function pillSlots(
  screen: OnboardingScreen,
  facts: Pick<OnboardingFacts, "storageSource">,
): PillSlot[] {
  const slots: PillSlot[] = [];
  for (const pill of screen.pills) {
    if (!pill.onlyOnFreeTier) slots.push({ kind: "pill", pill });
    else if (facts.storageSource === undefined) slots.push({ kind: "pending", key: pill.text });
    else if (facts.storageSource === "free") slots.push({ kind: "pill", pill });
  }
  return slots;
}
