"use client";

import { useCallback, useEffect, useState } from "react";
import { useAtom } from "jotai";
import { toast } from "sonner";
import { open as openFolderPicker } from "@tauri-apps/plugin-dialog";
import { FolderOpen, Info } from "lucide-react";

import Dialog from "@/components/ui/Dialog";
import { Button } from "@/components/ui/button";
import { captureDialogAtom } from "@/app/lib/capture/captureFlow";
import {
  createCaptureDrive,
  getCaptureDriveLocation,
  getCaptureDriveStatus,
  type CaptureDriveLocation,
  type CaptureDriveStatus,
} from "@/app/lib/tauri/capture";
import { errorMessage } from "@/app/lib/utils/errorUtils";

const TEXT = "text-body-03 text-drive-text-muted";

/**
 * Whether Rust keeps captures in a folder inside the one the user chose (a
 * folder too broad to upload whole, or a drive's root), so the dialog says
 * so. Compares paths only; the choice itself is Rust's.
 */
export function madeInsideChoice(chosen: string, used: string): boolean {
  const trim = (p: string) => p.replace(/[\\/]+$/, "");
  return trim(used) !== trim(chosen);
}

/** The folder shown in the dialog: the one picked, else Rust's for the state. */
export function shownLocation(
  status: CaptureDriveStatus | null,
  picked: CaptureDriveLocation | null,
): CaptureDriveLocation | null {
  if (picked) return picked;
  if (!status) return null;
  if (status.state === "needsSetup") return status.suggested;
  if (status.state === "pending") return status.location;
  return status.location ?? null;
}

/**
 * Where screenshots and recordings are kept: the folder the user chooses
 * (`hippius-captures` in Documents unless they choose another place), backed
 * up as a drive of its own, or filed in one of their drives when the folder
 * is inside it. Rust resolves the picked folder (a folder too broad to upload
 * whole gets a `hippius-captures` folder inside it) and this shows the
 * result before the user confirms. Opens on its own when a capture is waiting for an answer (Rust's
 * `capture_drive_setup_needed`: the capture is safe on this computer
 * meanwhile, and stays there if the user says Not now), and from Settings,
 * the Captures page and the Capture menus to move it. Every decision (where,
 * whether a folder can be used, what macOS will ask) is Rust's; this draws it.
 */
export default function CaptureDriveDialog() {
  const [dialog, setDialog] = useAtom(captureDialogAtom);
  const open = dialog?.kind === "captureDrive";
  const [status, setStatus] = useState<CaptureDriveStatus | null>(null);
  const [picked, setPicked] = useState<CaptureDriveLocation | null>(null);
  // The folder the user chose in the system picker, to say so when Rust
  // keeps captures in a new folder inside it.
  const [pickedFolder, setPickedFolder] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Reading where captures go can fail (the app is still starting, say):
  // the dialog then says so and offers to read it again, rather than
  // waiting forever with its buttons off.
  const [loadFailed, setLoadFailed] = useState(false);
  const load = useCallback(() => {
    setError(null);
    setLoadFailed(false);
    setStatus(null);
    getCaptureDriveStatus()
      .then(setStatus)
      .catch((e) => {
        setError(errorMessage(e));
        setLoadFailed(true);
      });
  }, []);

  useEffect(() => {
    if (!open) return;
    setPicked(null);
    setPickedFolder(null);
    load();
  }, [open, load]);

  const ready = status?.state === "ready";
  const waiting = status?.state === "needsSetup" ? status.waiting : 0;
  const location = shownLocation(status, picked);

  const close = () => {
    setDialog(null);
    // Not now, with a capture waiting: it is kept, and the user is told so.
    if (waiting > 0) {
      toast.info("Your capture is kept on this computer. Set up your Captures folder from the Captures page to upload it.");
    }
  };

  const choose = async () => {
    setError(null);
    const folder = await openFolderPicker({
      directory: true,
      multiple: false,
      title: "Choose where to keep your captures",
    }).catch(() => null);
    if (typeof folder !== "string") return;
    try {
      setPicked(await getCaptureDriveLocation(folder));
      setPickedFolder(folder);
    } catch (e) {
      // Rust's sentence: inside another drive, say.
      setError(errorMessage(e));
    }
  };

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const next = await createCaptureDrive(picked?.path ?? (status?.state === "pending" ? status.location.path : null));
      setDialog(null);
      if (next.state === "pending") {
        toast.warning(next.message);
      } else if (next.state === "ready") {
        toast.success(
          next.location ? `Captures are saved in ${next.location.place}.` : `Captures are saved in ${next.name}.`,
        );
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const title = ready ? "Move your captures folder" : "A folder for your captures";
  const primary =
    ready || picked ? "Use this folder" : status?.state === "pending" ? "Try again" : "Create folder";
  const madeInside = Boolean(picked && pickedFolder && madeInsideChoice(pickedFolder, picked.path));

  return (
    <Dialog
      open={open}
      onClose={close}
      title={title}
      // Wider than the default: the folder path and the permission note read
      // cramped at 440.
      size="lg"
      footer={
        <>
          <Button variant="secondary" size="xs" onClick={close}>
            {ready ? "Cancel" : "Not now"}
          </Button>
          <Button
            variant="primary"
            size="xs"
            loading={busy}
            disabled={!status || (ready && !picked)}
            onClick={() => void create()}
          >
            {primary}
          </Button>
        </>
      }
    >
        {ready ? (
          <p className={TEXT}>
            New screenshots and recordings are saved in the folder you choose. Captures you already took stay where
            they are.
          </p>
        ) : (
          <p className={TEXT}>
            Hippius Drive saves your screenshots and recordings in the folder below and backs them up, so each capture gets a
            link you can share.
            {waiting > 0 && (
              <>
                {" "}
                {waiting === 1
                  ? "The capture you just took is safe on this computer and uploads as soon as the folder is ready."
                  : `${waiting} captures are safe on this computer and upload as soon as the folder is ready.`}
              </>
            )}
          </p>
        )}

        <div className="flex flex-col gap-2">
          <span className="text-body-04 text-drive-text-muted">
            {ready && !picked ? "Saved in" : "Folder"}
          </span>
          <div
            data-testid="capture-drive-location"
            className="flex min-w-0 items-center gap-3 rounded-field border border-drive-border bg-drive-surface px-3 py-2.5"
          >
            <FolderOpen
              aria-hidden
              className="size-[18px] shrink-0 text-drive-accent"
              strokeWidth={2}
            />
            {location ? (
              <div className="min-w-0 flex-1">
                <p className="truncate text-body-03 text-drive-text" title={location.path}>
                  {location.place}
                </p>
                <p className="truncate text-body-04 text-drive-text-muted" title={location.path}>
                  {location.path}
                </p>
              </div>
            ) : status?.state === "ready" ? (
              <p className="min-w-0 flex-1 truncate text-body-03 text-drive-text">{status.name}</p>
            ) : loadFailed ? (
              <p className="min-w-0 flex-1 truncate text-body-03 text-drive-text-muted">
                Couldn&apos;t check your captures folder.
              </p>
            ) : (
              <span
                aria-hidden
                className="h-4 w-40 animate-pulse rounded bg-drive-skeleton motion-reduce:animate-none"
              />
            )}
          </div>
          {madeInside && (
            <p data-testid="capture-drive-made-inside" className="text-body-04 text-drive-text-muted">
              Hippius Drive makes a new folder for your captures inside the one you chose.
            </p>
          )}
          <button
            type="button"
            onClick={() => void choose()}
            disabled={busy || !status}
            className="self-start text-body-03 text-drive-accent underline-offset-2 hover:underline disabled:opacity-50"
          >
            Choose another location
          </button>
        </div>

        {status?.state === "pending" && !picked && (
          <p role="status" className={TEXT}>
            {status.message}
          </p>
        )}

        {location?.permissionNote && (
          <div className="flex items-start gap-2.5 rounded-field bg-drive-accent/10 px-3 py-2.5">
            <Info aria-hidden className="mt-0.5 size-4 shrink-0 text-drive-accent" />
            <p className="text-body-03 text-drive-text">{location.permissionNote}</p>
          </div>
        )}

        {error && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <p role="alert" className="text-body-03 text-drive-danger">
              {error}
            </p>
            {loadFailed && (
              <button
                type="button"
                onClick={load}
                className="text-body-03 text-drive-accent underline-offset-2 hover:underline"
              >
                Try again
              </button>
            )}
          </div>
        )}
    </Dialog>
  );
}
