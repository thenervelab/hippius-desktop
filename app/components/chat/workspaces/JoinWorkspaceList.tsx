"use client";

import { useState } from "react";
import { useAtomValue } from "jotai";
import type { MatrixClient } from "matrix-js-sdk";
import { Check, Globe, X } from "lucide-react";
import { toast } from "sonner";

import { chatCommunitySpaceAliasAtom } from "@/components/chat/chat-ui-atoms";
import WorkspaceAvatar from "@/components/chat/workspaces/WorkspaceAvatar";
import { Button } from "@/components/ui/button";
import { type WorkspaceInvite, acceptWorkspaceInvite, joinCommunity } from "@/lib/chat/spaces";
import { cn } from "@/lib/utils";

interface JoinWorkspaceListProps {
  client: MatrixClient;
  invites: readonly WorkspaceInvite[];
  /** Already a member of the community Space: hide that card. */
  inCommunity: boolean;
  onJoined: (spaceId: string) => void;
  className?: string;
}

/**
 * Pending Space invitations (accept joins the Space and its default
 * channels; decline leaves) and the always-available Hippius community.
 * Ported from the console; the community alias is the Rust-provided one.
 */
export default function JoinWorkspaceList({ client, invites, inCommunity, onJoined, className }: JoinWorkspaceListProps) {
  const [busy, setBusy] = useState<string | null>(null);
  const communitySpaceAlias = useAtomValue(chatCommunitySpaceAliasAtom);

  const respond = async (invite: WorkspaceInvite, accept: boolean) => {
    setBusy(invite.id);
    try {
      if (accept) {
        await acceptWorkspaceInvite(client, invite.id);
        toast.success(`Joined ${invite.name}`);
        onJoined(invite.id);
      } else {
        await client.leave(invite.id);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not respond to the invitation");
    } finally {
      setBusy(null);
    }
  };

  const browseCommunity = async () => {
    setBusy("community");
    try {
      const spaceId = await joinCommunity(client, communitySpaceAlias);
      toast.success("Welcome to the Hippius community");
      onJoined(spaceId);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not join the community");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className={cn("flex flex-col gap-3 font-geist", className)}>
      <div>
        <p className="text-sm font-medium leading-5 text-drive-text-body">Invitations</p>
        {invites.length === 0 ? (
          <p className="mt-1.5 rounded-field border border-dashed border-drive-border px-3 py-3 text-xs text-drive-text-muted">
            No pending invitations. Ask a workspace admin to invite you by handle or send you a link.
          </p>
        ) : (
          <ul className="mt-1.5 flex max-h-80 flex-col gap-1.5 overflow-y-auto" aria-label="Workspace invitations">
            {invites.map((invite) => (
              <li
                key={invite.id}
                className="flex items-center gap-2.5 rounded-field border border-drive-border bg-drive-muted px-3 py-2"
              >
                <WorkspaceAvatar client={client} name={invite.name} avatarMxc={invite.avatarMxc} size={32} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-drive-text" title={invite.name}>{invite.name}</p>
                  {invite.inviterId ? (
                    <p className="truncate text-[11px] text-drive-text-muted">
                      Invited by {client.getUser(invite.inviterId)?.displayName ?? invite.inviterId}
                    </p>
                  ) : null}
                </div>
                <Button
                  variant="primary"
                  size="sm"
                  className="h-8 gap-1 px-2.5 text-xs"
                  loading={busy === invite.id}
                  disabled={busy !== null && busy !== invite.id}
                  onClick={() => respond(invite, true)}
                  aria-label={`Accept invitation to ${invite.name}`}
                >
                  <Check className="size-3.5" aria-hidden /> Join
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8 text-drive-text-muted"
                  disabled={busy !== null}
                  onClick={() => respond(invite, false)}
                  aria-label={`Decline invitation to ${invite.name}`}
                >
                  <X className="size-4" aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {!inCommunity ? (
        <div>
          <p className="text-sm font-medium leading-5 text-drive-text-body">Public</p>
          <button
            type="button"
            onClick={browseCommunity}
            disabled={busy !== null || !communitySpaceAlias}
            className="mt-1.5 flex w-full items-center gap-2.5 rounded-field border border-drive-border bg-drive-surface px-3 py-2.5 text-left outline-none transition-colors hover:border-drive-border-strong hover:bg-drive-row-active focus-visible:ring-2 focus-visible:ring-drive-accent disabled:opacity-60"
            aria-busy={busy === "community"}
          >
            <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-drive-accent/10 text-drive-accent-link">
              <Globe className="size-4" aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium text-drive-text">Browse the Hippius community</span>
              <span className="block text-[11px] text-drive-text-muted">
                Open to everyone on Hippius: announcements, support, and the people building here.
              </span>
            </span>
          </button>
        </div>
      ) : null}
    </div>
  );
}
