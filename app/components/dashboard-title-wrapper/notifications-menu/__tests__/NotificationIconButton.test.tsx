import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

import NotificationIconButton, { notificationsLabel } from "../NotificationIconButton";

describe("NotificationIconButton", () => {
  it("names the bell with the unread count, not the bare badge number", () => {
    render(<NotificationIconButton count={3} />);
    expect(
      screen.getByRole("button", { name: "Notifications, 3 unread" }),
    ).toBeInTheDocument();
  });

  it("is just Notifications when nothing is unread", () => {
    expect(notificationsLabel(0)).toBe("Notifications");
    render(<NotificationIconButton count={0} />);
    expect(screen.getByRole("button", { name: "Notifications" })).toBeInTheDocument();
  });
});
