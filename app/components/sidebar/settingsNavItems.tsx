import {
  Bell,
  Camera,
  CloudDownload,
  FolderSync,
  KeyRound,
  MonitorSmartphone,
  Network,
  Settings2,
  Shield,
  ShieldCheck,
} from "lucide-react";
import { CAPTURE_SETTINGS_SECTION, type SettingsSection } from "./settingsNavGating";

/**
 * The Settings sidebar's entries, in a module of their own so the sidebar
 * and the Settings search (which lists results in this order, under these
 * names) both read them without importing each other.
 */

const ICON_CLASS = "size-[18px]";

/** The sidebar's groups, in order, labelled like the main sidebar's. */
export const SETTINGS_NAV_GROUPS = [
  { key: "general", label: "GENERAL" },
  { key: "account", label: "ACCOUNT" },
  { key: "app", label: "APP" },
] as const;

export interface SettingsNavItem {
  label: string;
  /** The one word under the icon on the collapsed rail; `label` is its tooltip and name. */
  railLabel: string;
  section: SettingsSection;
  group: (typeof SETTINGS_NAV_GROUPS)[number]["key"];
  icon: React.ReactNode;
}

// Exported so the nav-shape tests can assert the order. What people change
// most comes first, then the account's keys and devices, then the app
// itself. Billing is not here: it is Storage & Plan in the main sidebar.
export const settingsNavItems: SettingsNavItem[] = [
  {
    label: "General",
    railLabel: "General",
    section: "general",
    group: "general",
    icon: <Settings2 className={ICON_CLASS} strokeWidth={2} />,
  },
  {
    label: "Notifications",
    railLabel: "Alerts",
    section: "notifications",
    group: "general",
    icon: <Bell className={ICON_CLASS} strokeWidth={2} />,
  },
  {
    label: "Synced folders",
    railLabel: "Folders",
    section: "sync",
    group: "general",
    icon: <FolderSync className={ICON_CLASS} strokeWidth={2} />,
  },
  {
    label: "Screenshots & Recording",
    railLabel: "Capture",
    section: CAPTURE_SETTINGS_SECTION,
    group: "general",
    icon: <Camera className={ICON_CLASS} strokeWidth={2} />,
  },
  {
    label: "Security",
    railLabel: "Security",
    section: "security",
    group: "account",
    icon: <ShieldCheck className={ICON_CLASS} strokeWidth={2} />,
  },
  {
    label: "Devices",
    railLabel: "Devices",
    section: "devices",
    group: "account",
    icon: <MonitorSmartphone className={ICON_CLASS} strokeWidth={2} />,
  },
  {
    label: "Updates",
    railLabel: "Updates",
    section: "updates",
    group: "app",
    icon: <CloudDownload className={ICON_CLASS} strokeWidth={2} />,
  },
  {
    label: "Network",
    railLabel: "Network",
    section: "network",
    group: "app",
    icon: <Network className={ICON_CLASS} strokeWidth={2} />,
  },
  {
    label: "API Token",
    railLabel: "API",
    section: "api-key",
    group: "app",
    icon: <KeyRound className={ICON_CLASS} strokeWidth={2} />,
  },
  {
    label: "VPN",
    railLabel: "VPN",
    section: "vpn",
    group: "app",
    icon: <Shield className={ICON_CLASS} strokeWidth={2} />,
  },
];

