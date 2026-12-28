"use client";

import { AddLocalFolderDialog } from "@/components/page-sections/settings/AddLocalFolderDialog";
import { HcfsSetupDialog } from "@/components/page-sections/settings/HcfsSetupDialog";
import { MnemonicBackupDialog } from "@/components/page-sections/settings/MnemonicBackupDialog";

import type { DriveActions } from "./useDriveActions";
import type { DriveSetup } from "./useDriveSetup";
import type { DriveSources } from "./useDriveSources";

/** The setup dialogs a Drive view can open, whichever branch is on screen. */
export default function DriveSetupDialogs({
  setup,
  actions,
  refetchUserFiles,
}: {
  setup: DriveSetup;
  actions: DriveActions;
  refetchUserFiles: DriveSources["refetchUserFiles"];
}) {
  const {
    showHcfsSetup,
    setShowHcfsSetup,
    handleHcfsSetupComplete,
    isInitializing,
    showMnemonicBackup,
    mnemonicToBackup,
    handleMnemonicBackupConfirm,
  } = setup;
  const { showSyncFolderDialog, setShowSyncFolderDialog } = actions;

  return (
    <>
      <HcfsSetupDialog
        open={showHcfsSetup}
        onClose={() => setShowHcfsSetup(false)}
        onComplete={handleHcfsSetupComplete}
        loading={isInitializing}
      />

      <MnemonicBackupDialog
        open={showMnemonicBackup}
        mnemonic={mnemonicToBackup || ""}
        onConfirm={handleMnemonicBackupConfirm}
        onClose={handleMnemonicBackupConfirm}
      />

      {/* The same picker the Drive page opens from its own Sync a Folder
          button. Mounted here so Recent Files can offer it without
          navigating to Settings; renders nothing while closed. */}
      <AddLocalFolderDialog
        open={showSyncFolderDialog}
        onClose={() => setShowSyncFolderDialog(false)}
        onSuccess={() => {
          setShowSyncFolderDialog(false);
          refetchUserFiles();
        }}
      />
    </>
  );
}
