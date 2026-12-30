import { Suspense } from "react";
import SidebarSlot from "@/components/shell/SidebarSlot";
import MainColumn from "@/components/shell/MainColumn";
import SkipToContent from "@/components/shell/SkipToContent";
import SettingsReturnTracker from "@/components/shell/SettingsReturnTracker";
import TopBar from "@/components/top-bar";
import ResponsiveContent from "./ResponsiveContent";
import OnBoardingGuard from "./OnBoardingGuard";
import SyncEventLogger from "./SyncEventLogger";
import ConflictEventListener from "./ConflictEventListener";
import InsufficientCreditsDialog from "@/components/page-sections/drive/InsufficientCreditsDialog";
import FailedFilesListener from "./FailedFilesListener";
import FinderShareListener from "./FinderShareListener";
import FinderExtensionGuard from "@/components/FinderExtensionGuard";
import OpenAtLoginNotice from "@/components/OpenAtLoginNotice";
import InviteAutoSealListener from "./InviteAutoSealListener";
import FailedFilesModal from "@/components/page-sections/drive/FailedFilesModal";
import ShareFileModal from "@/components/page-sections/drive/ShareFileModal";
import RenameDialog from "@/components/page-sections/drive/RenameDialog";
import NewFolderDialog from "@/components/page-sections/drive/NewFolderDialog";
import CaptureHost from "@/components/capture/CaptureHost";
import ScreenshotEditorHost from "@/components/capture/editor/ScreenshotEditorHost";
import TrayFileActionHost from "@/components/tray/TrayFileActionHost";
import TrayUploadDialogHost from "@/components/tray/TrayUploadDialogHost";
import OsDropHost from "@/components/page-sections/drive/OsDropHost";
import UploadClashHost from "@/components/page-sections/drive/UploadClashHost";
import AppContextMenu from "@/components/ui/context-menu/AppContextMenu";
import AccountRecoveryDialog from "@/components/recovery/AccountRecoveryDialog";
import RecoveryEventListener from "@/components/recovery/RecoveryEventListener";
import FirstFolderHost from "./FirstFolderHost";
import ChatHost from "@/components/chat/ChatHost";
import GoldenHippoProvider from "@/components/golden-hippo/GoldenHippoProvider";
import GoldenHippoUploadListener from "@/components/golden-hippo/GoldenHippoUploadListener";

export default function ProtectedLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <OnBoardingGuard>
      {/* Owns the chat client for the whole signed-in session so
          notifications and the unread badge work off /chat. */}
      <ChatHost>
        {/* Where Back in Settings goes: the last page that was not Settings. */}
        <Suspense>
          <SettingsReturnTracker />
        </Suspense>
        <SyncEventLogger />
        <ConflictEventListener />
        <FailedFilesListener />
        <FinderShareListener />
        {/* Here, not in the app shell, so the Finder notice waits until
            someone is signed in and past the tour. */}
        <FinderExtensionGuard />
        {/* Once, after an update turned Open at login on for this computer. */}
        <OpenAtLoginNotice />
        {/* Delivers emailed invitation keys; does nothing while SHARED_DRIVES_ENABLED is off. */}
        <InviteAutoSealListener />
        <InsufficientCreditsDialog />
        <FailedFilesModal />
        <ShareFileModal />
        {/* Renders nothing while SHARED_DRIVES_ENABLED is off. */}
        <RenameDialog />
        <NewFolderDialog />
        <CaptureHost />
        {/* The screenshot editor, a full-screen layer over the page. */}
        <ScreenshotEditorHost />
        {/* Runs the tray popover's file actions (view, share, rename...). */}
        <TrayFileActionHost />
        {/* The tray's Upload tile: the "Upload File" dialog over any page. */}
        <TrayUploadDialogHost />
        {/* Files and folders dropped on the window from the OS, on any page
            whose view takes them (useOsDropTarget). */}
        <OsDropHost />
        {/* "Name already used" for every upload: Keep both, Replace or Skip. */}
        <UploadClashHost />
        {/* Replaces the WebView's Back / Reload / Inspect Element menu.
          Yields to the row and card menus, which handle their own
          right-clicks. */}
        <AppContextMenu />
        <RecoveryEventListener />
        <AccountRecoveryDialog />
        {/* The Hippius Drive folder setup kept for a new account, made once it can sync. */}
        <FirstFolderHost />
        {/* The December gift campaign (Golden Hippo): the sidebar card, the
            banner, the bell item and the gift dialog, which opens by itself
            once per sign-in while the round's gift waits. Renders only its
            children while GOLDEN_HIPPO_ENABLED is off. */}
        <GoldenHippoProvider autoOpen>
        <GoldenHippoUploadListener />
        {/* The app shell: the sidebar slot (title band with the traffic
            lights and the brand, over the route's sidebar) fixed on the
            left, and the main column (top bar over the page) beside it.
            A route swaps the sidebar with `useRouteSidebar`. */}
        <div className="flex h-screen w-full overflow-hidden bg-cover bg-center bg-no-repeat bg-fixed bg-[url('/logged-in-app-background.png')] dark:bg-[url('/logged-in-app-background-dark.png')]">
          <SkipToContent />
          <SidebarSlot />
          <MainColumn>
            <TopBar />
            <ResponsiveContent>{children}</ResponsiveContent>
          </MainColumn>
        </div>
        </GoldenHippoProvider>
      </ChatHost>
    </OnBoardingGuard>
  );
}
