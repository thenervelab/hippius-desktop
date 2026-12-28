import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
const toast = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { Icons } from "@/components/ui";
import { markAllRead } from "@/app/lib/helpers/notificationsDb";
import NotificationItem from "../NotificationItem";

const deletes = () => invoke.mock.calls.filter(([command]) => command === "delete_notification");

const show = () =>
  render(
    <NotificationItem id={7} icon={Icons.Document} notificationType="Files" notificationText="Sync finished" notificationTime="" />,
  );
const row = () => screen.getByRole("button", { name: "Sync finished" }).closest("div.group")!;

beforeEach(() => {
  toast.error.mockReset();
  invoke.mockReset().mockResolvedValue([]);
});

describe("deleting a notification", () => {
  it("brings the row back and says so when it could not be deleted", async () => {
    invoke.mockImplementation(async (command: string) => {
      if (command === "delete_notification") throw { kind: "Db", message: "locked" };
      return [];
    });
    show();
    fireEvent.click(screen.getByRole("button", { name: "Delete Sync finished" }));
    expect(row()).toHaveClass("opacity-0");
    await act(async () => void (await new Promise((r) => setTimeout(r, 200))));
    expect(toast.error).toHaveBeenCalledWith("Couldn't delete the notification");
    expect(row()).not.toHaveClass("opacity-0");
  });

  it("asks Rust once from the right click menu", async () => {
    show();
    fireEvent.contextMenu(row());
    fireEvent.click(screen.getByText("Delete this notification"));
    await act(async () => void (await new Promise((r) => setTimeout(r, 200))));
    expect(deletes()).toEqual([["delete_notification", { id: 7 }]]);
    expect(toast.error).not.toHaveBeenCalled();
  });
});

// A caller that says "done" must hear it when Rust refused.
it("passes a refusal on instead of swallowing it", async () => {
  invoke.mockRejectedValue({ kind: "Db", message: "locked" });
  await expect(markAllRead()).rejects.toMatchObject({ kind: "Db" });
});
