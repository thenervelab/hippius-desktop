import { describe, expect, it, vi } from "vitest";
import { createEvent, fireEvent, render, screen } from "@testing-library/react";

import MessageBody from "@/components/chat/MessageBody";
import type { MessageBody as Body } from "@/lib/chat/timeline";

function bodyOf(formatted: string): Body {
  return { text: "", formatted, emote: false, notice: false, redacted: false, decryptionFailed: false } as Body;
}

/** Click the message's one link; true when the click was left to the browser. */
function clickLink(formatted: string, onRoomLinkClick = vi.fn()) {
  render(<MessageBody body={bodyOf(formatted)} senderName="Ada" onRoomLinkClick={onRoomLinkClick} />);
  const link = screen.getByText("link");
  const click = createEvent.click(link);
  // jsdom does not navigate, so what is checked is whether the default was stopped.
  fireEvent(link, click);
  return !click.defaultPrevented;
}

describe("links in a message", () => {
  it("opens a room link in the app", () => {
    const onRoom = vi.fn();
    expect(clickLink('<a href="https://matrix.to/#/!general:hippius.com">link</a>', onRoom)).toBe(false);
    expect(onRoom).toHaveBeenCalledWith("!general:hippius.com");
  });

  it.each(["https://matrix.to/#/nothing", "https://matrix.to/#/%E0%A4%A", "matrix:unknown/thing"])(
    "does nothing for one the app cannot route: %s",
    (href) => {
      const onRoom = vi.fn();
      expect(clickLink(`<a href="${href}">link</a>`, onRoom)).toBe(false);
      expect(onRoom).not.toHaveBeenCalled();
    },
  );

  it("leaves a web link to the system browser", () => {
    expect(clickLink('<a href="https://hippius.com/">link</a>')).toBe(true);
    expect(screen.getByText("link")).toHaveAttribute("target", "_blank");
  });
});
