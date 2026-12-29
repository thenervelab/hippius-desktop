import { beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";

import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";

const invoke = vi.fn();
const save = vi.fn();
const revealItemInDir = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: (...a: unknown[]) => save(...a) }));
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir: (...a: unknown[]) => revealItemInDir(...a) }));
vi.mock("@tauri-apps/api/path", () => ({
  downloadDir: async () => "/Users/me/Downloads",
  join: async (...parts: string[]) => parts.join("/"),
}));
vi.mock("@/app/lib/drive/unclearDrive", () => ({ refuseUnclearDrive: () => false }));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), loading: vi.fn(() => "t1"), info: vi.fn(), dismiss: vi.fn() },
}));

const { downloadFile } = await import("@/app/lib/utils/downloadFile");
const { exportFolderZipToPath } = await import("@/app/lib/utils/downloadFolder");

function file(overrides: Partial<FormattedUserFile> = {}): FormattedUserFile {
  return {
    name: "report.pdf",
    actualFileName: "report.pdf",
    createdAt: 0,
    arionHash: "",
    arionCid: "",
    minerIds: [],
    isAssigned: true,
    lastChargedAt: 0,
    isErasureCoded: false,
    mainReqHash: "",
    label: "Docs",
    source: "/Users/me/Hippius/Docs/report.pdf",
    syncStatus: "synced",
    ...overrides,
  };
}

type ActionOptions = { id?: string | number; action: { label: string; onClick: () => void } };

beforeEach(() => {
  vi.clearAllMocks();
  invoke.mockImplementation(async (cmd: string) =>
    cmd === "resolve_file_info" ? { sync_path: "/Users/me/Hippius/Docs", relative_name: "report.pdf" } : undefined,
  );
  revealItemInDir.mockResolvedValue(undefined);
});

describe("file download toasts", () => {
  it("shows nothing while the Save dialog is open, and nothing when it is cancelled", async () => {
    save.mockResolvedValue(null);
    await downloadFile(file(), "5Me");
    expect(toast.loading).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalledWith("export_file", expect.anything());
  });

  it("starts the progress toast after a path is chosen and ends it with Show in the file manager", async () => {
    save.mockImplementation(async () => {
      // The dialog comes first: no spinner behind it.
      expect(toast.loading).not.toHaveBeenCalled();
      return "/Users/me/Downloads/report.pdf";
    });
    await downloadFile(file(), "5Me");
    expect(toast.loading).toHaveBeenCalledWith("Downloading report.pdf");
    const [message, options] = vi.mocked(toast.success).mock.calls[0] as unknown as [string, ActionOptions];
    expect(message).toBe("Downloaded report.pdf");
    expect(options.id).toBe("t1");
    expect(options.action.label).toMatch(/^Show in /);

    options.action.onClick();
    expect(revealItemInDir).toHaveBeenCalledWith("/Users/me/Downloads/report.pdf");
  });

  it("turns the same toast into the error when the export fails", async () => {
    save.mockResolvedValue("/Users/me/Downloads/report.pdf");
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "resolve_file_info") return { sync_path: "/s", relative_name: "report.pdf" };
      throw new Error("disk full");
    });
    await downloadFile(file(), "5Me");
    expect(toast.error).toHaveBeenCalledWith("Download failed: disk full", { id: "t1" });
  });
});

describe("folder download toasts", () => {
  it("uses one loading toast that the result replaces, never an endless info toast", async () => {
    await exportFolderZipToPath({
      folderName: "Photos",
      polkadotAddress: "5Me",
      outputZipPath: "/Users/me/Downloads/Photos.zip",
    });
    expect(toast.info).not.toHaveBeenCalled();
    expect(toast.loading).toHaveBeenCalledWith("Downloading Photos");
    const [message, options] = vi.mocked(toast.success).mock.calls[0] as unknown as [string, ActionOptions];
    expect(message).toBe("Downloaded Photos");
    expect(options.id).toBe("t1");
    options.action.onClick();
    expect(revealItemInDir).toHaveBeenCalledWith("/Users/me/Downloads/Photos.zip");
  });

  it("replaces the loading toast with the error", async () => {
    invoke.mockRejectedValue(new Error("no space"));
    await exportFolderZipToPath({
      folderName: "Photos",
      polkadotAddress: "5Me",
      outputZipPath: "/Users/me/Downloads/Photos.zip",
    });
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("no space"), { id: "t1" });
    expect(toast.success).not.toHaveBeenCalled();
  });
});
