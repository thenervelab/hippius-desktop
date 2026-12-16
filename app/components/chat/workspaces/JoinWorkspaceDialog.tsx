"use client";

import { useAtom, useSetAtom } from "jotai";
import type { MatrixClient } from "matrix-js-sdk";

import { joinWorkspaceOpenAtom, rightPanelAtom, selectedRoomIdAtom } from "@/components/chat/chat-ui-atoms";
import type { WorkspacesState } from "@/components/chat/hooks/useWorkspaces";
import JoinWorkspaceList from "@/components/chat/workspaces/JoinWorkspaceList";
import { Button } from "@/components/ui/button";
import Dialog from "@/components/ui/Dialog";

/** "Join a workspace" from the rail's "+": invitations and the community. Ported from the console. */
export default function JoinWorkspaceDialog({ client, workspaces }: { client: MatrixClient; workspaces: WorkspacesState }) {
  const [open, setOpen] = useAtom(joinWorkspaceOpenAtom);
  const setSelectedRoomId = useSetAtom(selectedRoomIdAtom);
  const setRightPanel = useSetAtom(rightPanelAtom);
  const inCommunity = workspaces.workspaces.some((w) => w.isCommunity);

  return (
    <Dialog
      open={open}
      onClose={() => setOpen(false)}
      title="Join a workspace"
      layer="gate"
      size="lg"
      footer={
        <Button type="button" variant="plain" size="compact" onClick={() => setOpen(false)}>
          Close
        </Button>
      }
    >
      <JoinWorkspaceList
        client={client}
        invites={workspaces.invites}
        inCommunity={inCommunity}
        onJoined={(spaceId) => {
          workspaces.setActiveWorkspaceId(spaceId);
          setSelectedRoomId(null);
          setRightPanel(null);
          setOpen(false);
        }}
      />
    </Dialog>
  );
}
