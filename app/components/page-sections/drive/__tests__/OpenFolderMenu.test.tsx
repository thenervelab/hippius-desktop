import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

const push = vi.hoisted(() => vi.fn());
vi.mock("@/app/lib/hooks/useNavigationLoader", () => ({ default: () => ({ push }) }));

import OpenFolderMenu from "../OpenFolderMenu";

const renderMenu = (props: React.ComponentProps<typeof OpenFolderMenu>) => render(<OpenFolderMenu {...props} />);
const open = (name: string) => fireEvent.keyDown(screen.getByRole("button", { name }), { key: "Enter" });

beforeEach(() => push.mockClear());

describe("OpenFolderMenu", () => {
  it("downloads the folder and goes to Shared links", async () => {
    const onDownloadFolder = vi.fn();
    renderMenu({ onDownloadFolder });
    open("Folder actions");
    fireEvent.click(await screen.findByRole("menuitem", { name: "Download folder" }));
    expect(onDownloadFolder).toHaveBeenCalledTimes(1);
    open("Folder actions");
    fireEvent.click(await screen.findByRole("menuitem", { name: "Shared links" }));
    expect(push).toHaveBeenCalledWith("/shares");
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

  it("offers no download where the folder cannot be packed", async () => {
    renderMenu({});
    open("Folder actions");
    expect(await screen.findByRole("menuitem", { name: "Shared links" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Download folder" })).toBeNull();
  });
});
