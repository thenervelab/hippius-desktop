"use client";
import { useAtomValue } from "jotai";
import { usePathname } from "next/navigation";
import { shellSidebarCollapsedAtom } from "@/components/sidebar/sideBarAtoms";
import { CONTENT_COLUMN_MAX_W } from "@/components/shell/contentColumn";
import cn from "@/app/lib/utils/cn";
import ConflictsBanner from "@/components/ui/ConflictsBanner";
import MassDeleteBanner from "@/components/ui/MassDeleteBanner";
import EmptyRemoteBanner from "@/components/ui/EmptyRemoteBanner";
import CreditsExhaustedBanner from "@/components/billing/CreditsExhaustedBanner";
import OfflineBanner from "@/components/ui/OfflineBanner";
import { SyncReauthRequiredAlert } from "@/components/ui/SyncReauthRequiredAlert";
import FileDetailsDialog from "../components/page-sections/drive/FileDetailsDialog";
import ShareDrivePanel from "../components/page-sections/drive/ShareDrivePanel";
import ShareInsightsSheet from "../components/page-sections/shares/insights/ShareInsightsSheet";
import FolderInsightsPanel from "../components/page-sections/shares/folder-insights/FolderInsightsPanel";
import TicketPanel from "../components/page-sections/support/TicketPanel";
import ShareDialog from "../components/page-sections/drive/share-dialog/ShareDialog";
import GoldenHippoBanner from "@/components/golden-hippo/GoldenHippoBanner";
import { pageShowsGiftBanner } from "@/components/golden-hippo/giftPlacement";
import SyncFilesHandler from "./SyncFilesHandler";
import { MAIN_CONTENT_ID } from "@/components/shell/SkipToContent";

export default function ResponsiveContent({
  children,
}: {
  children: React.ReactNode;
}) {
  const collapsed = useAtomValue(shellSidebarCollapsedAtom);
  const pathname = usePathname();

  return (
    // The margin that clears the sidebar, and the collapse animation, belong
    // to the shell's MainColumn around this, so the top bar moves with it.
    <div className="flex min-h-0 w-full flex-1 overflow-hidden">
      {/* Focusable so "Skip to content" can land here; no ring, as on Drive web. */}
      <main
        id={MAIN_CONTENT_ID}
        tabIndex={-1}
        className="flex h-full w-full flex-col overflow-hidden outline-none"
      >
        {/* System alerts: sticky so they stay visible while scrolling. 14px
            between them and to the page, the gap its cards have; nothing at
            all while there is none. */}
        <div className="sticky top-0 z-30 flex flex-col gap-3.5 px-3 [&:has(section)]:pb-3.5">
          <OfflineBanner />
          <ConflictsBanner />
          <MassDeleteBanner />
          <EmptyRemoteBanner />
          <CreditsExhaustedBanner />
          {/* `SyncReauthRequiredAlert` auto-renders null unless Rust's
              `restore_session` flagged `sync_requires_reauth = true`
              (keychain-miss for a mnemonic user). Mounting it here in
              the sticky toolbar makes it visible on every authenticated
              route — the previous FilesContainer-only mount missed
              users whose last-visited page was /wallet, /billing, etc. */}
          <SyncReauthRequiredAlert />
        </div>

        {/* Scrollable content area — serves as container query context */}
        <div className="flex-1 overflow-y-auto @container flex flex-col">
          {/* Cap + center the content column on every page so cards and
              grids keep a sane aspect when the viewport is very wide in
              CSS px (zoomed out or large monitors). Below the cap this is
              a no-op. Note the @container above is the uncapped scroll
              area, so container-query breakpoints still see the full
              viewport width — fine, since 1800px fits every max layout. */}
          <div className={cn("w-full mx-auto flex-1 flex flex-col font-geist", CONTENT_COLUMN_MAX_W)}>
            {/* The December gift (Golden Hippo) on the signed-in pages,
                while the sidebar's gift card is not on screen: one way in
                at a time, and none in Settings. Nothing when the campaign
                has nothing to say. */}
            {pageShowsGiftBanner(collapsed, pathname) ? (
              <GoldenHippoBanner className="mx-3 mb-3.5 shrink-0" />
            ) : null}
            {children}
          </div>
        </div>
        <SyncFilesHandler />
      </main>
      <FileDetailsDialog />
      {/* The side panels share one slot: opening one closes the others
          (`global-atoms/sidePanelAtoms`). */}
      <ShareInsightsSheet />
      <FolderInsightsPanel />
      <ShareDrivePanel />
      <TicketPanel />
      <ShareDialog />
    </div>
  );
}
