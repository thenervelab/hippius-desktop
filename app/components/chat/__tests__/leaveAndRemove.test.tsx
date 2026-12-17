import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { MatrixClient, Room } from "matrix-js-sdk";

import type { RoomSummary } from "@/lib/chat/rooms";

vi.mock("@/components/chat/UserAvatar", () => ({ default: () => <span data-testid="avatar" /> }));
vi.mock("@/components/chat/hooks/usePresence", () => ({
  usePresence: () => () => ({ state: "unknown", lastActiveAgo: null, statusMsg: null }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const { default: RoomDetailsPanel } = await import("@/components/chat/RoomDetailsPanel");
const { default: MemberProfilePanel } = await import("@/components/chat/MemberProfilePanel");

const leave = vi.fn(async () => ({}));
const kick = vi.fn(async () => ({}));
const client = { getUserId: () => "@me:hippius.com", on: vi.fn(), off: vi.fn(), leave, kick } as unknown as MatrixClient;

const member = { userId: "@ada:hippius.com", name: "Ada", powerLevel: 0, getMxcAvatarUrl: () => null };
const room = {
  roomId: "!general",
  getMember: () => member,
  getJoinedMembers: () => [member],
  getMembersWithMembership: () => [],
  canInvite: () => false,
  currentState: { maySendStateEvent: () => false, hasSufficientPowerLevelFor: () => true },
} as unknown as Room;
const summary = { id: "!general", kind: "channel", name: "general", isPublic: true, memberCount: 1 } as unknown as RoomSummary;

beforeEach(() => {
  leave.mockClear();
  kick.mockClear();
});

describe("leaving a channel from its details", () => {
  const ask = () => {
    render(<RoomDetailsPanel client={client} room={room} summary={summary} />);
    fireEvent.click(screen.getByRole("button", { name: "Leave channel" }));
    return screen.getByRole("dialog");
  };

  it("leaves only once the question is answered", async () => {
    const dialog = ask();
    expect(within(dialog).getByText("Leave #general?")).toBeInTheDocument();
    expect(leave).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Leave channel" }));
    await waitFor(() => expect(leave).toHaveBeenCalledWith("!general"));
  });

  it("stays when the answer is Cancel", async () => {
    const dialog = ask();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(leave).not.toHaveBeenCalled();
  });
});

describe("removing someone from a channel", () => {
  const ask = () => {
    render(<MemberProfilePanel client={client} room={room} summary={summary} userId={member.userId} />);
    fireEvent.click(screen.getByRole("button", { name: "Remove from channel" }));
    return screen.getByRole("dialog");
  };

  it("removes them only once the question is answered", async () => {
    const dialog = ask();
    expect(within(dialog).getByText("Remove Ada from #general?")).toBeInTheDocument();
    expect(kick).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(kick).toHaveBeenCalledWith("!general", member.userId));
  });

  it("keeps them when the answer is Cancel", async () => {
    const dialog = ask();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(kick).not.toHaveBeenCalled();
  });
});
