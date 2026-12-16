// What is shared with one account is never another's answer: both listings
// are kept per account, so switching account asks again and shows nothing of
// the last one meanwhile.
import { type ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const session = vi.hoisted(() => ({ account: "5First" as string | null }));
vi.mock("@/app/lib/wallet-auth-context", () => ({
  useWalletAuth: () => ({ polkadotAddress: session.account }),
}));
const ipc = vi.hoisted(() => ({ drives: vi.fn(), folders: vi.fn() }));
vi.mock("@/app/lib/tauri/sharedDrives", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/tauri/sharedDrives")>()),
  listMyDriveMemberships: () => ipc.drives(),
  listMyFolderGrants: () => ipc.folders(),
}));
vi.mock("@/app/lib/featureFlags", () => ({ SHARED_DRIVES_ENABLED: true, FOLDER_ROLES_ENABLED: true }));

import { useMyFolderGrants, useSharedDriveMemberships } from "@/app/lib/hooks/useSharedDriveRoles";

const DRIVE = { ownerSs58: "5Owner", folderHash: "a1", displayLabel: "Design", role: "writer" };
const FOLDER = { ownerSs58: "5Owner", folderHash: "a1", pathPrefix: "Clients/ACME", role: "writer" };

beforeEach(() => {
  session.account = "5First";
  ipc.drives.mockReset();
  ipc.folders.mockReset();
});

it("starts empty for the next account, and asks for its own", async () => {
  ipc.drives.mockResolvedValueOnce([DRIVE]);
  ipc.folders.mockResolvedValueOnce([FOLDER]);
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result, rerender } = renderHook(
    () => ({ drives: useSharedDriveMemberships(), folders: useMyFolderGrants().grants }),
    { wrapper },
  );
  await waitFor(() => expect(result.current.drives).toHaveLength(1));
  await waitFor(() => expect(result.current.folders).toHaveLength(1));

  ipc.drives.mockResolvedValue([]);
  ipc.folders.mockResolvedValue([]);
  session.account = "5Second";
  rerender();

  expect(result.current.drives).toHaveLength(0);
  expect(result.current.folders).toHaveLength(0);
  await waitFor(() => expect(ipc.drives).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(ipc.folders).toHaveBeenCalledTimes(2));
});
