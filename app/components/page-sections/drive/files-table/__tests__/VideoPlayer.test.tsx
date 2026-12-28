import React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";

// The player puts the whole window into fullscreen. When it goes while the
// window is fullscreen (the viewer moved to the next file, or closed), the
// window must come out of it: the exit button went with the player.

const win = vi.hoisted(() => ({ setFullscreen: vi.fn(() => Promise.resolve()) }));

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => true,
  invoke: vi.fn(() => Promise.resolve({ os: "macos", supportsMkv: true })),
}));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => win }));
vi.mock("@vidstack/react", () => ({
  MediaPlayer: React.forwardRef<HTMLDivElement, { children?: React.ReactNode }>(function MediaPlayer(
    { children },
    ref,
  ) {
    return <div ref={ref}>{children}</div>;
  }),
  MediaProvider: () => <div data-media-provider />,
  isHLSProvider: () => false,
}));
vi.mock("@vidstack/react/player/layouts/default", () => ({
  defaultLayoutIcons: {},
  DefaultVideoLayout: () => (
    <button type="button" aria-label="Enter Fullscreen">
      Fullscreen
    </button>
  ),
}));
vi.mock("@vidstack/react/player/styles/default/theme.css", () => ({}));
vi.mock("@vidstack/react/player/styles/default/layouts/video.css", () => ({}));
vi.mock("../VideoPlayer.css", () => ({}));
vi.mock("../VideoPlayerError", () => ({ default: () => null }));
vi.mock("@/app/components/page-sections/drive/file-preview/hlsIpcLoader", () => ({ HLS_PREVIEW_CONFIG: {} }));

import VideoPlayer from "../VideoPlayer";

const FILE = { name: "talk.mp4", actualFileName: "talk.mp4" } as FormattedUserFile;

function player() {
  return render(
    <VideoPlayer videoUrl="asset://localhost/talk.mp4" fileFormat="mp4" file={FILE} handleFileDownload={vi.fn()} />,
  );
}

describe("VideoPlayer fullscreen", () => {
  it("takes the window out of fullscreen when the player goes", async () => {
    win.setFullscreen.mockClear();
    const { unmount } = player();
    fireEvent.click(screen.getByRole("button", { name: "Enter Fullscreen" }));
    await waitFor(() => expect(win.setFullscreen).toHaveBeenCalledWith(true));

    unmount();
    await waitFor(() => expect(win.setFullscreen).toHaveBeenLastCalledWith(false));
  });

  it("leaves the window alone when it never went fullscreen", async () => {
    win.setFullscreen.mockClear();
    const { unmount } = player();
    unmount();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(win.setFullscreen).not.toHaveBeenCalled();
  });
});
