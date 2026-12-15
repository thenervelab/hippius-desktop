// Modal that creates a public share link for a synced file or folder.
//
// Lifecycle (`share-link/useShareFlow`, one file per body in `share-link/`):
//
//   `choosing`: the item's live link when it has one, else the create form:
//                access, expiry and the link's switches, before any mint.
//   `running`:  mint IPC in flight. For a FILE or a folder COPY: progress
//                bar + filename (indeterminate sweep until real progress
//                arrives). For a FOLDER in a drive: a plain spinner, as the
//                mint is one metadata POST with no encrypt/upload phases, so
//                a bar would imply work that isn't happening.
//   `done`:     link is ready. Read-only URL with an inline copy
//                button, auto-copied to clipboard, Open / Done /
//                Revoke actions.
//   `error`:    IPC failed. Inline error message + Try again / Close.

"use client";

import { Icons } from "@/components/ui";
import { FramedDialog } from "@/components/ui/FramedDialog";
import { ExistingLinkBody, ExistingLinkSkeleton } from "./ExistingLinkBody";
import ChoosingBody from "./share-link/ChoosingBody";
import { DIALOG_TITLE } from "./share-link/copy";
import DoneBody from "./share-link/DoneBody";
import ErrorBody from "./share-link/ErrorBody";
import MintingBody from "./share-link/MintingBody";
import RunningBody from "./share-link/RunningBody";
import { useShareFlow } from "./share-link/useShareFlow";

export { PASSWORD_NO_COMMENTS, SWITCHES_NOT_ON } from "./share-link/copy";

export default function ShareFileModal() {
  const flow = useShareFlow();
  if (!flow.open) return null;

  const { state, choosing, existing, filename, source, close } = flow;

  return (
    <FramedDialog
      open
      onClose={close}
      title={DIALOG_TITLE}
      icon={<Icons.Link className="size-4 text-white" />}
      maxWidth="max-w-[585px]"
    >
      {choosing === "checking" && <ExistingLinkSkeleton />}

      {existing && <ExistingLinkBody {...existing} filename={filename} />}

      {choosing === "form" && (
        <ChoosingBody
          key={source.sessionKey}
          filename={filename}
          previewSubject={source.previewSubject}
          folderKind={source.folderKind}
          sizeBytes={source.sizeBytes}
          sizePending={source.sizePending}
          refusal={source.refusal}
          modifiedSecsAgo={source.modifiedSecsAgo}
          onConfirm={flow.onConfirmChoice}
          onCancel={close}
          onUpgrade={flow.upgrade}
        />
      )}

      {state.kind === "running" &&
        (flow.isLiveFolder ? (
          <MintingBody filename={filename} onCancel={close} />
        ) : (
          <RunningBody
            filename={filename}
            progress={state.progress}
            onCancel={close}
          />
        ))}

      {state.kind === "done" && (
        <DoneBody
          link={state.link}
          fileName={filename}
          password={state.link.password}
          chatPreview={state.chatPreview}
          engagement={state.engagement}
          expiry={state.expiry}
          onCopy={flow.onCopy}
          onOpen={flow.onOpenInBrowser}
          onClose={close}
          onUpgrade={flow.upgrade}
          onRevoke={flow.onRevoke}
        />
      )}

      {state.kind === "error" && (
        <ErrorBody
          message={state.message}
          filename={filename}
          onRetry={flow.onRetry}
          onClose={close}
        />
      )}
    </FramedDialog>
  );
}
