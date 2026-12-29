import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

import OpenFolderMenu from "../OpenFolderMenu";

const renderMenu = (props: React.ComponentProps<typeof OpenFolderMenu>) => render(<OpenFolderMenu {...props} />);
const open = (name: string) => fireEvent.keyDown(screen.getByRole("button", { name }), { key: "Enter" });

describe("OpenFolderMenu", () => {
  it("downloads the folder, and offers nothing account-wide", async () => {
    const onDownloadFolder = vi.fn();
    renderMenu({ onDownloadFolder });
    open("Folder actions");
    // "Shared links" opened every link in the account, not this folder's.
    expect(screen.queryByRole("menuitem", { name: "Shared links" })).toBeNull();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Download folder" }));
    expect(onDownloadFolder).toHaveBeenCalledTimes(1);
  });

  it("says the folder is being packed, and does not start it twice", async () => {
    const onDownloadFolder = vi.fn();
    renderMenu({ onDownloadFolder, isDownloadingFolder: true });
    const trigger = screen.getByRole("button", { name: "Folder actions, downloading" });
    expect(trigger.querySelector("svg")).toHaveClass("animate-spin");
    open("Folder actions, downloading");
    fireEvent.click(await screen.findByRole("menuitem", { name: /Download folder/ }));
    expect(onDownloadFolder).not.toHaveBeenCalled();
  });

  it("reads the list again, from the menu and from Cmd or Ctrl and R", async () => {
    const onRefresh = vi.fn();
    renderMenu({ onRefresh });
    open("Folder actions");
    fireEvent.click(await screen.findByRole("menuitem", { name: "Refresh" }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: "r" });
    expect(onRefresh).toHaveBeenCalledTimes(1);
    const reload = new KeyboardEvent("keydown", { key: "r", ctrlKey: true, metaKey: true, cancelable: true });
    window.dispatchEvent(reload);
    expect(onRefresh).toHaveBeenCalledTimes(2);
    // Or the window itself would reload.
    expect(reload.defaultPrevented).toBe(true);
  });

  it("orders by the type of file, which has no column of its own, and turns it around", async () => {
    const onSortingChange = vi.fn();
    const { rerender } = renderMenu({ sorting: [], onSortingChange });
    const pick = async () => {
      open("Folder actions");
      fireEvent.keyDown(await screen.findByRole("menuitem", { name: "Sort by" }), { key: "ArrowRight" });
      fireEvent.click(await screen.findByRole("menuitemradio", { name: "File Type" }));
    };
    await pick();
    expect(onSortingChange).toHaveBeenLastCalledWith([{ id: "type", desc: false }]);
    rerender(<OpenFolderMenu sorting={[{ id: "type", desc: false }]} onSortingChange={onSortingChange} />);
    await pick();
    expect(onSortingChange).toHaveBeenLastCalledWith([{ id: "type", desc: true }]);
  });

  it("offers no download where the folder cannot be packed", async () => {
    renderMenu({ onRefresh: vi.fn() });
    open("Folder actions");
    expect(await screen.findByRole("menuitem", { name: "Refresh" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Download folder" })).toBeNull();
  });

  it("is not drawn with nothing to offer", () => {
    renderMenu({});
    expect(screen.queryByRole("button", { name: "Folder actions" })).toBeNull();
  });
});
