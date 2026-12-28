"use client";
import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import { useWalletAuth } from "@/lib/wallet-auth-context";
import dynamic from "next/dynamic";
import { openAppLink } from "@/app/lib/utils/links";
import cn from "@/app/lib/utils/cn";
import BoxSimple from "../ui/icons/BoxSimple";
import MiddleTruncate from "../ui/MiddleTruncate";
import { Setting, Logout, TrendUp, Star } from "@/components/ui/icons";
import { ChevronsUpDown, Globe, Monitor, Moon, Sun } from "lucide-react";
import { DRIVE_ORIGIN } from "@/app/lib/driveOrigin";
import { useAppTheme } from "@/app/lib/theme-context";
import { THEME_OPTIONS, type ThemePreference } from "@/app/lib/theme";
import { accountMenuHeadName, resolveAccountIdentity } from "./accountIdentity";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  MENU_ITEM_DESTRUCTIVE_CLASS,
} from "@/components/ui/dropdown-menu";
import {
  updateDialogOpenAtom,
  updateStore,
} from "@/app/components/updater/updateStore";
import { openChannelDialog } from "@/app/components/updater/releaseChannelStore";
import { currentReleaseChannel, type ReleaseChannel } from "@/lib/tauri/updates";

const Avatar = dynamic(() => import("boring-avatars"), { ssr: false });

/** The account menu's link to the Drive web app. "Drive" in menus, as on the web. */
export const OPEN_DRIVE_WEB_LABEL = "Open Drive on the web";

/**
 * The account menu's rows, spaced as the Drive web app's: 32px tall, 12px
 * in, 8px between the icon and the label.
 */
const ACCOUNT_MENU_ITEM_CLASS = "h-8 gap-2 px-3 py-1.5";

interface ProfileCardProps {
  collapsed?: boolean;
  // When true, the row is horizontally centered. SidebarFooter only sets this
  // once the collapse animation has finished, so the centering doesn't
  // interfere with the in-flight transition.
  centered?: boolean;
}

/**
 * Light, dark and system, in the account menu.
 *
 * The switch lived only in Settings -> General, which is two clicks and a
 * page away from wherever somebody notices the theme is wrong. It stays there
 * too: this is the same preference read through the same context, not a
 * second one, so the two can never disagree.
 *
 * A row of three rather than a toggle, because the preference has three
 * states and a toggle can only offer two. "System" is the default and the one
 * a toggle would quietly destroy the moment it was touched.
 *
 * It sits right under who is signed in and above Settings, as in the Drive
 * web app's menu.
 */
const THEME_ICON: Record<ThemePreference, typeof Sun> = {
  light: Sun,
  dark: Moon,
  system: Monitor,
};

export const ThemeMenuRow: React.FC = () => {
  const { isLoaded, themePreference, setThemePreference } = useAppTheme();
  // The static-export prerender cannot know the stored preference, and
  // `isLoaded` alone is not enough: an outer boundary can hydrate and set it
  // before this row hydrates, so the first client render already had a
  // preference the prerendered markup did not. React does not patch that up,
  // which leaves the wrong button looking selected until something
  // re-renders. A mount flag owned by this row is false in both places by
  // construction, so the two always agree.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const ready = mounted && isLoaded;

  return (
    <div
      role="radiogroup"
      aria-label="Theme"
      className="flex h-8 items-center gap-1 pl-3 pr-1"
    >
      <span className="flex-1 text-[14px] font-medium leading-[18px] tracking-[-0.28px] text-drive-text-menu">
        Theme
      </span>
      <span className="flex items-center gap-0.5 rounded-[8px] bg-drive-shell p-0.5">
        {THEME_OPTIONS.map((option) => {
          const Icon = THEME_ICON[option.value];
          const selected = ready && themePreference === option.value;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={option.label}
              title={option.label}
              disabled={!ready}
              onClick={() => setThemePreference(option.value)}
              className={cn(
                "flex size-6 items-center justify-center rounded-[6px] transition-colors",
                selected
                  ? "bg-drive-surface text-drive-text shadow-[0px_1px_2px_0px_rgba(0,0,0,0.08)] dark:bg-drive-nav-active"
                  : "text-drive-text-account hover:text-drive-text",
              )}
            >
              <Icon className="size-3.5" />
            </button>
          );
        })}
      </span>
    </div>
  );
};

const ProfileCard: React.FC<ProfileCardProps> = ({
  collapsed = false,
  centered = false,
}) => {
  const { oauthSession, polkadotAddress, logout } = useWalletAuth();
  // The lane this build came from, read once. It is compiled into the binary,
  // so it cannot change while the app runs — a switch installs a different
  // build and restarts.
  const [channel, setChannel] = useState<ReleaseChannel | null>(null);
  const router = useRouter();

  useEffect(() => {
    let cancelled = false;
    currentReleaseChannel()
      .then((value) => {
        if (!cancelled) setChannel(value);
      })
      // An older backend without the command. The item stays hidden rather
      // than guessing a lane and offering the wrong action.
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  // Prefer OAuth substrate address; fall back to locally-derived address for mnemonic logins.
  const displayAddress =
    oauthSession?.substrateAddress || polkadotAddress || null;

  // Who the account belongs to, resolved the same way the Drive web app
  // resolves it: the sign-in identity leads, because users were mistaking
  // the address for a deposit address.
  const identity = resolveAccountIdentity(oauthSession, displayAddress ?? "");
  const headName = accountMenuHeadName(identity);

  // The Drive web app this build belongs with (staging builds open the
  // staging Drive), in the browser.
  const handleOpenDriveWeb = () => {
    void openAppLink(DRIVE_ORIGIN);
  };

  const handleOpenUpdate = () => {
    updateStore.set(updateDialogOpenAtom, true);
  };

  const handleExploreBeta = () => {
    openChannelDialog();
  };

  const handleOpenSettings = () => {
    router.push("/settings");
  };

  const handleSignOut = () => {
    void logout();
  };

  if (!displayAddress) return null;

  const avatarNode = (
    // relative so the avatar paints above the absolutely-positioned hover
    // layer in the expanded trigger (positioned, z-auto → later in paint order).
    <span className="relative size-[30px] rounded-full overflow-hidden flex-shrink-0">
      <Avatar
        colors={["#D3DFF8", "#183E91", "#3167DE", "#A6F4C5"]}
        name={displayAddress}
        size={30}
        variant="pixel"
      />
    </span>
  );

  // Shared name + account-number block. The up/down chevron sits beside it,
  // centred on the row (Figma), not on the name line.
  const renderIdentity = () => (
    // relative: paint above the trigger's hover layer (see avatarNode).
    // overflow-hidden: the trigger itself must stay overflow-visible (it
    // would clip the hover layer), so text clipping lives here instead.
    <span className="relative flex flex-col items-start min-w-0 flex-1 overflow-hidden">
      {/* `w-full min-w-0`, like the address row below: without it this row
          sizes to its content, overflows the clipping parent, and takes
          the chevron off the right edge with it — the chevron was simply
          not visible. With it the TEXT gives way instead, and the chevron
          (shrink-0) always renders. */}
      <span className="flex w-full min-w-0 items-center gap-1.5">
        {/* The sign-in identity for an OAuth account, the address for a
            mnemonic one, shortened in the MIDDLE to the rail's width
            (`MiddleTruncate`): an email keeps its domain, an address both
            ends. Nothing is shortened by a character count first, since a
            count cannot know the window, the zoom or the font. */}
        <MiddleTruncate
          text={identity.primary}
          className="text-sm font-medium font-inter leading-[18px] text-zinc-800 dark:text-grey-light-600 tracking-[-0.4px] text-left"
        />
      </span>
      {/* The address, under the sign-in identity — the console's layout.
          It used to carry the chain's block height, which said nothing
          about the account and left the address nowhere on the card. The
          height is gone rather than relocated: it is a node-health
          reading, not an account fact, and this card answers "who am I
          signed in as". */}
      <span className="flex items-center gap-1 w-full min-w-0">
        <BoxSimple className="size-[13px] text-black-700 dark:text-grey-light-600 flex-shrink-0" />
        <MiddleTruncate
          text={identity.address}
          kind="address"
          className="text-[10px] font-medium leading-[14px] text-primary-50 dark:text-primary-brand-dark tracking-[-0.2px]"
        />
      </span>
    </span>
  );

  return (
    <DropdownMenu>
      <div
        className={cn(
          // No overflow-hidden: it would clip the hover pill's bleed flat.
          // Text clipping is handled inside renderIdentity instead.
          "flex items-center gap-1.5 w-full h-11",
          // Center the avatar in the collapsed rail. Without this it's
          // left-aligned and the px-0 button (30px) sits flush-left, looking
          // clipped against the rail edge at high zoom.
          (centered || collapsed) && "justify-center",
        )}
      >
        {/* The entire identity card is the trigger: clicking anywhere on it
            opens the menu. Copy is no longer bound to this click. */}
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label="Open account menu"
            className={cn(
              // No focus ring (Radix returns focus here on close; a ring
              // showed the browser/brand blue as a clipped bar).
              "group flex items-center outline-none",
              // Collapsed: a fixed 36px circle around the 30px avatar — the
              // hover surface is a concentric halo painted by the button
              // itself. rem-sized like the rail, so it scales 1:1 at every
              // zoom level.
              // Expanded: the button is a LAYOUT-ONLY box — no padding,
              // margin, or background, so the avatar/address can never drift
              // out of alignment with the footer. The glassy hover pill is the
              // absolutely-positioned layer below, decoupled from layout.
              // self-stretch fills the 44px row so :hover covers the whole
              // row height, not just the 30px content band.
              collapsed
                ? cn(
                    "size-9 shrink-0 justify-center rounded-full transition-colors duration-200",
                    "hover:bg-white/30 focus-visible:bg-white/30 data-[state=open]:bg-white/30",
                    "dark:hover:bg-white/10 dark:focus-visible:bg-white/10 dark:data-[state=open]:bg-white/10",
                  )
                : "relative flex-1 self-stretch gap-1.5 min-w-0",
            )}
          >
            {!collapsed && (
              // Glass pill matching the nav links' surface (NavItem:
              // hover:bg-white/30 dark:hover:bg-white/10), spanning the full
              // 44px row and 6px past the content on both sides, within the
              // footer's px-3 gutters. Out of
              // flow, so the row's gap and metrics ignore it. It deliberately
              // KEEPS pointer events: as a child of the trigger, hovering or
              // clicking the pill's bleed makes the button itself :hover /
              // receive the click, so the whole visual pill is interactive —
              // exactly like the links' padded box.
              <span
                aria-hidden
                className={cn(
                  "absolute -inset-x-1.5 inset-y-0 rounded-lg transition-colors duration-200",
                  "group-hover:bg-white/30 group-focus-visible:bg-white/30 group-data-[state=open]:bg-white/30",
                  "dark:group-hover:bg-white/10 dark:group-focus-visible:bg-white/10 dark:group-data-[state=open]:bg-white/10",
                )}
              />
            )}
            {avatarNode}
            {!collapsed && renderIdentity()}
            {!collapsed && (
              <ChevronsUpDown
                aria-hidden
                className="relative mr-2.5 size-4 shrink-0 text-drive-text-stat"
                strokeWidth={2}
              />
            )}
          </button>
        </DropdownMenuTrigger>
      </div>

      <DropdownMenuContent
        align="start"
        side="top"
        sideOffset={8}
        className={cn(
          // The Drive web app's account menu: 3px in from its edge, 32px rows.
          "gap-0.5 rounded-lg p-[3px]",
          // Match the menu to the trigger row via Radix's measured width, with
          // a floor: the head's name and email are wider than the collapsed
          // rail, and matching it clipped them.
          collapsed
            ? "w-[248px]"
            : "w-[max(248px,var(--radix-dropdown-menu-trigger-width))]",
        )}
      >
        {/* Who is signed in, as in the Drive web app: one 32px row, the
            avatar, the name and the email under it. Never the address: an
            account with no name or email says what kind of account it is,
            and the address is in Settings, Security, with Copy. */}
        <div
          data-testid="account-menu-identity"
          className="mb-1.5 flex h-8 items-center gap-2 px-2.5"
        >
          <span className="flex shrink-0 overflow-hidden rounded-full">
            <Avatar
              colors={["#D3DFF8", "#183E91", "#3167DE", "#A6F4C5"]}
              name={displayAddress}
              size={26}
              variant="pixel"
            />
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <MiddleTruncate
              text={headName}
              className="text-[12px] font-normal leading-[1.109] tracking-[-0.24px] text-drive-text"
            />
            {identity.menuEmail && (
              <MiddleTruncate
                text={identity.menuEmail}
                kind="email"
                className="text-[9px] font-medium leading-[13px] tracking-[-0.18px] text-drive-text-muted"
              />
            )}
          </span>
        </div>

        <ThemeMenuRow />

        {/* Settings, then the other place your Drive opens, as the Drive web
            app has Settings, then the desktop app. */}
        <DropdownMenuItem onSelect={handleOpenSettings} className={ACCOUNT_MENU_ITEM_CLASS}>
          <Setting className="size-4 shrink-0" />
          <span>Settings</span>
        </DropdownMenuItem>

        <DropdownMenuItem onSelect={handleOpenDriveWeb} className={ACCOUNT_MENU_ITEM_CLASS}>
          <Globe className="size-4 shrink-0" />
          <span>{OPEN_DRIVE_WEB_LABEL}</span>
        </DropdownMenuItem>

        {/* The desktop's own: updates, and the beta lane. */}
        <DropdownMenuItem onSelect={handleOpenUpdate} className={ACCOUNT_MENU_ITEM_CLASS}>
          <TrendUp className="size-4 shrink-0" />
          <span>Check for updates</span>
        </DropdownMenuItem>

        {/* Hidden on the internal lane, which cannot switch: it publishes no
            manifest, so there is nothing to install in either direction. */}
        {channel !== null && channel !== "staging" && (
          <DropdownMenuItem onSelect={handleExploreBeta} className={ACCOUNT_MENU_ITEM_CLASS}>
            <Star className="size-4 shrink-0" />
            {/* Label names what the item DOES, so it never claims to join a
                channel the user is already on. */}
            <span>{channel === "beta" ? "Leave beta" : "Explore beta"}</span>
          </DropdownMenuItem>
        )}

        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={handleSignOut}
          className={cn(ACCOUNT_MENU_ITEM_CLASS, MENU_ITEM_DESTRUCTIVE_CLASS)}
        >
          <Logout className="size-4 shrink-0" />
          <span>Sign out</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

export default ProfileCard;
