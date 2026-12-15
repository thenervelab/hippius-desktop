import { fireEvent, screen } from "@testing-library/react";

/**
 * The names in the viewer's More menu, opened from the keyboard (jsdom has no
 * real pointer events). Empty when there is nothing to offer: the viewer then
 * draws no More button at all.
 */
export function openMoreMenu(): string[] {
  const trigger = screen.queryByRole("button", { name: "More actions" });
  if (!trigger) return [];
  fireEvent.keyDown(trigger, { key: "Enter" });
  return screen.getAllByRole("menuitem").map((item) => item.textContent ?? "");
}

export function chooseFromMoreMenu(name: string) {
  openMoreMenu();
  fireEvent.click(screen.getByRole("menuitem", { name }));
}
