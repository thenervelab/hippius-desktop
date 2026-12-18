import { fireEvent, screen } from "@testing-library/react";

/** Opens a submenu of the menu on screen as the keyboard does, and returns its rows. */
export async function openSubmenu(name: "Share" | "Save"): Promise<HTMLElement[]> {
  const trigger = screen.getByRole("menuitem", { name });
  trigger.focus();
  fireEvent.keyDown(trigger, { key: "ArrowRight" });
  const card = await screen.findByRole("menu", { name });
  return Array.from(card.querySelectorAll<HTMLElement>('[role="menuitem"]'));
}
