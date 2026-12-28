import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

vi.mock("../../DriveOnboarding", () => ({ default: () => <div>Your folders</div> }));
vi.mock("../../files-table/FilesTableSkeleton", () => ({ default: () => <div>Loading files</div> }));
vi.mock("../../card-view/CardViewSkeleton", () => ({ default: () => <div>Loading cards</div> }));

import DriveGate from "../DriveGate";

type Props = ComponentProps<typeof DriveGate>;

const gate = (over: { route?: object; setup?: object; error?: unknown }) =>
  render(
    <DriveGate
      viewMode="list"
      showUploadedBy={false}
      error={over.error ?? null}
      onRetry={() => {}}
      isStorageFull={false}
      route={{ isNested: false, isRemoteRoot: false, isLocalDriveOpen: false, isOnLocalView: false, ...over.route } as unknown as Props["route"]}
      setup={{
        isCheckingSyncPath: false,
        isLoadingPrivatePath: false,
        isSyncPathConfigured: true,
        showCurrentStartSyncingSelector: false,
        handleOnboardingSyncStarted: () => {},
        ...over.setup,
      } as unknown as Props["setup"]}
      navigation={{ handleSelectFolderFromCards: () => {}, handleSelectRemoteFolderFromCards: () => {} } as unknown as Props["navigation"]}
    >
      <div>The files</div>
    </DriveGate>,
  );

const failed = { kind: "Http", message: "connection refused" };

describe("DriveGate", () => {
  // The drive list reads its own data and says itself when that fails.
  it("keeps the drive list when the file listing failed", () => {
    gate({ route: { isOnLocalView: true }, error: failed });
    expect(screen.getByText("Your folders")).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load your files right now.")).not.toBeInTheDocument();
  });

  it("keeps the first sync setup when the file listing failed", () => {
    gate({ setup: { isSyncPathConfigured: false }, error: failed });
    expect(screen.getByText("Your folders")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says the files could not be read where the files would show", () => {
    gate({ route: { isLocalDriveOpen: true }, error: failed });
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load your files right now.");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.queryByText("The files")).not.toBeInTheDocument();
  });

  it("shows the files when they were read", () => {
    gate({ route: { isLocalDriveOpen: true } });
    expect(screen.getByText("The files")).toBeInTheDocument();
  });
});
