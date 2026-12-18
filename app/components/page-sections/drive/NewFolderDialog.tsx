"use client";

import React, { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useAtom, useAtomValue } from "jotai";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import Dialog from "@/components/ui/Dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import SyncFolderSelect, { useRemoteUploadTargets } from "@/components/ui/SyncFolderSelect";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import { hasConfiguredDrivesAtom } from "@/app/lib/global-atoms/unpinAtoms";
import { useCreateFolder } from "@/app/lib/hooks/useCreateFolder";
import { errorMessage } from "@/app/lib/utils/errorUtils";
import { notifyFilesMutated } from "@/app/lib/utils/fileMutationEvents";
import {
  newFolderTargetAtom,
  type NewFolderTarget,
} from "@/app/lib/global-atoms/contextMenuAtoms";

/**
 * The one New Folder dialog, mounted once in `app/(pages)/layout.tsx`
 * beside the rename and share dialogs. Every surface opens it by setting
 * `newFolderTargetAtom`.
 *
 * It dispatches on the target's kind rather than being two dialogs: a
 * synced drive gets a real directory (`create_sync_folder`) and a browsed
 * one gets a registered folder entity (`create_remote_folder`). The name
 * is validated in Rust in both cases, so a failure shows the backend's
 * sentence rather than a second copy of the rules here.
 *
 * **When no folder is open it ASKS which drive**, through the app's own
 * `SyncFolderSelect` — the same picker the upload flows use, so a drive
 * is chosen the same way everywhere and remote drives come with it. An
 * earlier version defaulted to the main drive silently, which either
 * failed outright on an account with no private sync path or put the
 * folder somewhere the user was not looking. A folder landing in the
 * wrong drive is harder to notice than a question.
 */
const NewFolderDialog: React.FC = () => {
  const [target, setTarget] = useAtom(newFolderTargetAtom);
  const { polkadotAddress } = useWalletAuth();
  const queryClient = useQueryClient();
  const createFolder = useCreateFolder();
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<NewFolderTarget | null>(null);
  const [busy, setBusy] = useState(false);
  // Latched synchronously: `busy` only flips on the next render, so Enter
  // autorepeat could otherwise fire two creates from one dialog.
  const inFlight = useRef(false);

  const open = target !== null;
  // A target that already names a drive came from a view with a folder
  // open, so there is nothing to ask.
  const needsDrive = open && !target?.label;
  const destination = needsDrive ? picked : target;
  // Nothing to choose from: the picker shows nothing then, and Create would
  // stay off without a word. Said only once the online drives are known too.
  const hasDrives = useAtomValue(hasConfiguredDrivesAtom);
  const { data: onlineDrives } = useRemoteUploadTargets(needsDrive && !hasDrives);
  const noDrive = needsDrive && !picked && !hasDrives && onlineDrives?.length === 0;
  const router = useRouter();

  useEffect(() => {
    if (!target) return;
    setName("");
    setPicked(null);
    inFlight.current = false;
  }, [target]);

  const close = () => {
    if (busy) return;
    setTarget(null);
  };

  const create = async () => {
    const trimmed = name.trim();
    if (!destination || !polkadotAddress || !trimmed || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      await createFolder({ accountId: polkadotAddress, destination, name: trimmed });
      toast.success(`Created "${trimmed}"`);
      setTarget(null);
      // Wakes the cached lists AND the nested folder listings, which only
      // react to the window event.
      await notifyFilesMutated(queryClient, polkadotAddress);
    } catch (err) {
      // Rust validates the name and owns the sentence.
      toast.error(errorMessage(err));
      inFlight.current = false;
    } finally {
      setBusy(false);
    }
  };

  const canCreate = Boolean(name.trim()) && destination !== null;
  // Where it will land, said under the field when no folder is open. The
  // picker hides itself when the account has only one drive, so without this
  // the dialog would not name the drive at all.
  const driveName = destination?.driveName ?? destination?.label;
  const whereLabel = target?.parentPath
    ? `${driveName ?? ""}/${target.parentPath}`.replace(/^\//, "")
    : driveName;

  return (
    <Dialog
      header="band"
      size="panel"
      open={open}
      onClose={close}
      title="New folder"
      footer={
        <>
          <Button
            type="button"
            variant="secondary"
            size="xs"
            onClick={close}
            disabled={busy}
          >
            Cancel
          </Button>
          {noDrive ? (
            <Button
              type="button"
              variant="primary"
              size="xs"
              onClick={() => {
                close();
                router.push("/files");
              }}
            >
              Go to My Drive
            </Button>
          ) : (
            <Button
              type="button"
              variant="primary"
              size="xs"
              loading={busy}
              disabled={!canCreate}
              onClick={() => void create()}
            >
              Create
            </Button>
          )}
        </>
      }
    >
      {needsDrive && (
        <SyncFolderSelect
          label="Drive"
          includeRemote
          value={picked?.label ?? null}
          onChange={(label, _path, remote, name) =>
            setPicked({
              kind: remote ? "remote" : "local",
              label,
              driveName: name ?? label,
            })
          }
        />
      )}

      {noDrive ? (
        <p className="text-body-03 text-drive-text-muted">
          You have no drive to put a folder in yet. Sync a folder first.
        </p>
      ) : (
        <Input
          id="new-folder-name"
          fieldSize="dialog"
          autoFocus
          value={name}
          placeholder="Untitled folder"
          aria-label="Folder name"
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void create();
          }}
        />
      )}
      {needsDrive && whereLabel && (
        <p className="text-body-04 text-drive-text-muted">
          Created in <span className="font-medium">{whereLabel}</span>
        </p>
      )}
    </Dialog>
  );
};

export default NewFolderDialog;
