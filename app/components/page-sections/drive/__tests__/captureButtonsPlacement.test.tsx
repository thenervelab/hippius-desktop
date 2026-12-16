import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRef, type ComponentProps } from "react";
import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { captureRecordingAtom, captureSupportedAtom } from "@/app/lib/capture/captureFlow";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => Promise.resolve(null)) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), warning: vi.fn() } }));
vi.mock("@/app/lib/featureFlags", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/featureFlags")>()),
  SCREEN_CAPTURE_ENABLED: true,
}));
// The header's navigation and credit hooks reach for the router and the
// wallet; only the toolbar's capture controls are under test here.
vi.mock("@/lib/hooks/useFilesNavigation", () => ({ useFilesNavigation: () => ({ navigateToFilesView: vi.fn() }) }));
vi.mock("@/app/lib/hooks/useNavigationLoader", () => ({ default: () => ({ push: vi.fn() }) }));

// The upload dialogs bring the wallet and the sync config with them.
vi.mock("../FolderUploadDialog", () => ({ default: () => null }));
vi.mock("../FolderToFolderUploadDialog", () => ({ default: () => null }));
vi.mock("../UploadFileHost", () => ({ default: () => null }));

import DriveHeader from "../DriveHeader";

const noop = () => {};

function renderHeader(props: Partial<ComponentProps<typeof DriveHeader>> = {}) {
  const store = createStore();
  store.set(captureSupportedAtom, true);
  store.set(captureRecordingAtom, true);
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <Provider store={store}>
      <DriveHeader
        formattedStorageSize="1 GB"
        allFilteredDataLength={0}
        viewMode="list"
        setViewMode={noop}
        searchTerm=""
        handleSearchChange={noop}
        activeFilters={[]}
        handleRemoveFilter={noop}
        refetchUserFiles={noop}
        uploadFileRef={createRef()}
        selectedFileSizes={[]}
        onFileExtensionChange={noop}
        onDateRangeChange={noop}
        onFileSizesChange={noop}
        openDriveLabel="Work"
        openDriveDisplayName="Work"
        breadcrumbSegments={[]}
        {...props}
      />
    </Provider>
    </QueryClientProvider>,
  );
}

function expectBoth() {
  const group = screen.getByRole("group", { name: "Screen capture" });
  expect(within(group).getByRole("button", { name: "Screenshot" })).toBeInTheDocument();
  expect(within(group).getByRole("button", { name: "Record" })).toBeInTheDocument();
}

/**
 * The line over an open folder is its name and path. Uploads and captures are
 * in the New menus, and what is left of the old buttons is in a small menu.
 */
describe("the title line of an open drive", () => {
  it("has no upload or capture buttons", () => {
    renderHeader();
    expect(screen.queryByRole("group", { name: "Screen capture" })).toBeNull();
    for (const name of [/^File$/, /^Folder$/, "New Folder", "Download Folder", "Shared Links"]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
  });

  // Nothing above it lists captures, so the page they land on keeps them.
  it("keeps the capture buttons on the Captures page", () => {
    renderHeader({ hideBreadcrumbRoot: true });
    expectBoth();
  });

  it("offers Download folder inside a folder, and Shared links", async () => {
    const onDownloadFolder = vi.fn();
    renderHeader({ isNested: true, nestedFolderName: "Photos", onDownloadFolder });
    fireEvent.keyDown(screen.getByRole("button", { name: "Folder actions" }), { key: "Enter" });
    expect(await screen.findByRole("menuitem", { name: "Shared links" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitem", { name: "Download folder" }));
    expect(onDownloadFolder).toHaveBeenCalledTimes(1);
  });
});

const here = dirname(fileURLToPath(import.meta.url));
const onboarding = readFileSync(join(here, "../DriveOnboarding.tsx"), "utf8");

/**
 * The folder list's toolbar. DriveOnboarding is the whole Drive page (plans,
 * banners, dialogs), too much to render for one row; its source is pinned.
 */
describe("the capture buttons on the Drive main page", () => {
  const toolbar = onboarding.slice(onboarding.indexOf("headerAction={"), onboarding.indexOf("onOpenRow={handleOpenRow}"));

  it("lead the folder list's toolbar at its compact size", () => {
    expect(toolbar).toContain('<CaptureButtons size="compact" />');
    expect(toolbar.indexOf("<CaptureButtons")).toBeLessThan(toolbar.indexOf("UPLOAD_FOLDER_BUTTON_LABEL"));
  });

  // Uploads need a drive picked here; a capture does not.
  it("are not gated on being able to upload", () => {
    expect(toolbar.indexOf("<CaptureButtons")).toBeLessThan(toolbar.indexOf("{canUpload &&"));
  });

  it("replace the old Capture dropdown", () => {
    expect(onboarding).not.toContain("CaptureMenu");
  });
});
