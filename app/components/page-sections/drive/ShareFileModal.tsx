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

import { useRef } from "react";

import Dialog from "@/components/ui/Dialog";
import { StepsBackContext, takeStepBack, type StepBack } from "@/components/page-sections/shares/rules/stepBack";
import { ExistingLinkBody, ExistingLinkSkeleton } from "./ExistingLinkBody";
import ChoosingBody from "./share-link/ChoosingBody";
import { dialogTitle } from "./share-link/copy";
import DoneBody from "./share-link/DoneBody";
import ErrorBody from "./share-link/ErrorBody";
import MintingBody from "./share-link/MintingBody";
import RunningBody from "./share-link/RunningBody";
import { useShareFlow } from "./share-link/useShareFlow";

export { PASSWORD_NO_COMMENTS, SWITCHES_NOT_ON } from "./share-link/copy";

export default function ShareFileModal() {
  const flow = useShareFlow();
  // The finished link's levels: Escape leaves one at a time.
  const steps = useRef<StepBack[]>([]);
  if (!flow.open) return null;

  const { state, choosing, existing, filename, source, close } = flow;

  return (
    <Dialog
      header="band"
      size="panel"
      // A Finder click can open this while another dialog is up.
      layer="top"
      open
      onClose={() => {
        if (!takeStepBack(steps, true)) close();
      }}
      onEscapeKeyDown={(event) => {
        if (takeStepBack(steps, false)) event.preventDefault();
      }}
      title={dialogTitle(source.folderKind !== null)}
      // Every other step draws the name itself.
      srDescription={state.kind === "done" ? filename : undefined}
    >
      {choosing === "checking" && <ExistingLinkSkeleton />}

      {existing && <ExistingLinkBody key={source.sessionKey} {...existing} filename={filename} />}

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
        <StepsBackContext.Provider value={steps}>
          <DoneBody
            link={state.link}
            fileName={filename}
            password={state.link.password}
            chatPreview={state.chatPreview}
            engagement={state.engagement}
            expiry={state.expiry}
            autoCopied={flow.autoCopied}
            onCopy={flow.onCopy}
            onOpen={flow.onOpenInBrowser}
            onClose={close}
            onUpgrade={flow.upgrade}
            onRevoke={flow.onRevoke}
          />
        </StepsBackContext.Provider>
      )}

      {state.kind === "error" && (
        <ErrorBody
          message={state.message}
          filename={filename}
          onRetry={flow.onRetry}
          onClose={close}
        />
      )}
    </Dialog>
  );
}
