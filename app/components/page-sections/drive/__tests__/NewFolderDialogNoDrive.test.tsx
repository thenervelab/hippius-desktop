// New folder with nothing open: whether there is a drive to put it in.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createStore, Provider } from "jotai";

const listRemoteFolders = vi.fn();
vi.mock("@/app/lib/utils/restoreUtils", () => ({ listRemoteFolders: (...args: unknown[]) => listRemoteFolders(...args) }));
vi.mock("@/app/lib/wallet-auth-context", () => ({ useWalletAuth: () => ({ polkadotAddress: "5Test" }) }));
vi.mock("@/app/lib/hooks/useCreateFolder", () => ({ useCreateFolder: () => vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

import { newFolderTargetAtom } from "@/app/lib/global-atoms/contextMenuAtoms";
import { driveStatusesLoadedAtom } from "@/app/lib/global-atoms/unpinAtoms";
import NewFolderDialog from "../NewFolderDialog";

const NO_DRIVE = /You have no drive/;

function open() {
  const store = createStore();
  store.set(driveStatusesLoadedAtom, true);
  store.set(newFolderTargetAtom, { kind: "local" } as never);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Provider store={store}>
        <NewFolderDialog />
      </Provider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  listRemoteFolders.mockReset();
});
afterEach(cleanup);

describe("New folder without a drive on this computer", () => {
  it("says so once the online drives are known to be none", async () => {
    listRemoteFolders.mockResolvedValue([]);
    open();
    expect(await screen.findByText(NO_DRIVE)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Go to My Drive" })).toBeInTheDocument();
  });

  it("does not say so while the online drives are being read", async () => {
    listRemoteFolders.mockReturnValue(new Promise(() => {}));
    open();
    await waitFor(() => expect(listRemoteFolders).toHaveBeenCalled());
    expect(screen.queryByText(NO_DRIVE)).not.toBeInTheDocument();
    expect(screen.getByLabelText("Folder name")).toBeInTheDocument();
  });

  it("asks for a name when there is an online drive", async () => {
    listRemoteFolders.mockResolvedValue([{ label: "Work" }]);
    open();
    await waitFor(() => expect(listRemoteFolders).toHaveBeenCalled());
    expect(screen.queryByText(NO_DRIVE)).not.toBeInTheDocument();
    expect(screen.getByLabelText("Folder name")).toBeInTheDocument();
  });
});
