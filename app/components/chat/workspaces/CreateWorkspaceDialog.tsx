"use client";

import { useAtom, useSetAtom } from "jotai";
import type { MatrixClient } from "matrix-js-sdk";

import { createWorkspaceOpenAtom, rightPanelAtom, selectedRoomIdAtom } from "@/components/chat/chat-ui-atoms";
import type { WorkspacesState } from "@/components/chat/hooks/useWorkspaces";
import CreateWorkspaceForm from "@/components/chat/workspaces/CreateWorkspaceForm";
import Dialog from "@/components/ui/Dialog";

/** "Create a workspace" from the rail's "+", for people who already have one. Ported from the console. */
export default function CreateWorkspaceDialog({ client, workspaces }: { client: MatrixClient; workspaces: WorkspacesState }) {
  const [open, setOpen] = useAtom(createWorkspaceOpenAtom);
  const setSelectedRoomId = useSetAtom(selectedRoomIdAtom);
  const setRightPanel = useSetAtom(rightPanelAtom);

  return (
    <Dialog open={open} onClose={() => setOpen(false)} title="Create a workspace" layer="gate" size="lg">
      {open ? (
        <CreateWorkspaceForm
          key="create"
          client={client}
          onCancel={() => setOpen(false)}
          onCreated={({ spaceId, channelIds }) => {
            workspaces.setActiveWorkspaceId(spaceId);
            setSelectedRoomId(channelIds[0] ?? null);
            setRightPanel(null);
            setOpen(false);
          }}
        />
      ) : null}
    </Dialog>
  );
}
