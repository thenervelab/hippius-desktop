import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";

import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";

/**
 * The PDF frame shows whatever content type the asset protocol answers with,
 * and that comes from the file's bytes, not its name. So the body asks first
 * and mounts a frame only for a real PDF.
 */
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => ({ os: "macos" })),
}));

const resolved = vi.hoisted(() => ({
  value: { url: "", localPath: "", isLoading: false, error: null as string | null },
}));
vi.mock("@/app/lib/hooks/useViewableFileUrl", () => ({
  useViewableFileUrl: () => resolved.value,
}));
vi.mock("../previewBytes", () => ({ openInDefaultApp: vi.fn() }));
vi.mock("../PreviewSurface", () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("../PreviewState", () => ({
  PreviewFallback: ({ title }: { title: string }) => <p role="alert">{title}</p>,
}));

const { default: PdfPreviewBody } = await import("../PdfPreviewBody");

const file = { name: "report.pdf" } as FormattedUserFile;
const body = () => <PdfPreviewBody file={file} handleFileDownload={vi.fn()} />;
const frame = () => document.querySelector("iframe");

const show = (name: string) => {
  resolved.value = {
    url: `asset://localhost/${name}`,
    localPath: `/${name}`,
    isLoading: false,
    error: null,
  };
};
const answer = (type: string, status = 200) =>
  new Response(null, { status, headers: { "content-type": type } });

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  show("report.pdf");
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("PdfPreviewBody", () => {
  it("mounts the frame only once the file is known to be a PDF", async () => {
    let reply: (response: Response) => void = () => {};
    fetchMock.mockReturnValue(new Promise((resolve) => (reply = resolve)));
    render(body());

    expect(fetchMock).toHaveBeenCalledWith(
      "asset://localhost/report.pdf",
      expect.objectContaining({ method: "HEAD" }),
    );
    expect(frame()).toBeNull();

    await act(async () => reply(answer("application/pdf")));
    expect(frame()).toHaveAttribute("src", "asset://localhost/report.pdf");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each(["text/html", "image/svg+xml", "application/octet-stream", "text/html; x=application/pdf", ""])(
    "shows the error and no frame for a .pdf served as %j",
    async (type) => {
      fetchMock.mockResolvedValue(answer(type));
      render(body());

      expect(await screen.findByRole("alert")).toHaveTextContent("Failed to load PDF");
      expect(frame()).toBeNull();
    },
  );

  it("shows the error when the file is not served", async () => {
    fetchMock.mockResolvedValue(answer("application/pdf", 403));
    render(body());

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(frame()).toBeNull();
  });

  it("asks for one byte when HEAD does not get through", async () => {
    fetchMock
      .mockRejectedValueOnce(new TypeError("Load failed"))
      .mockResolvedValueOnce(answer("application/pdf", 206));
    render(body());

    await waitFor(() => expect(frame()).not.toBeNull());
    expect(fetchMock).toHaveBeenLastCalledWith(
      "asset://localhost/report.pdf",
      expect.objectContaining({ headers: { Range: "bytes=0-0" } }),
    );
  });

  it("shows the error when neither request gets through", async () => {
    fetchMock.mockRejectedValue(new TypeError("Load failed"));
    render(body());

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(frame()).toBeNull();
  });

  it("does not let an earlier file's answer show a later one", async () => {
    let first: (response: Response) => void = () => {};
    fetchMock.mockReturnValueOnce(new Promise((resolve) => (first = resolve)));
    const view = render(body());

    show("other.pdf");
    fetchMock.mockResolvedValueOnce(answer("text/html"));
    view.rerender(body());
    expect(await screen.findByRole("alert")).toBeInTheDocument();

    await act(async () => first(answer("application/pdf")));
    expect(frame()).toBeNull();
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  it("takes the frame away when a checked file is followed by another", async () => {
    fetchMock.mockResolvedValueOnce(answer("application/pdf"));
    const view = render(body());
    await waitFor(() => expect(frame()).not.toBeNull());

    show("other.pdf");
    fetchMock.mockReturnValueOnce(new Promise(() => {}));
    view.rerender(body());
    expect(frame()).toBeNull();
  });
});
