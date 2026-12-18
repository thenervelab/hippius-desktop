import { describe, it, expect, vi, beforeEach } from "vitest";

const fs = vi.hoisted(() => ({ stat: vi.fn() }));
vi.mock("@tauri-apps/plugin-fs", () => fs);

import {
  attachmentRefusal,
  pickedAttachmentRefusal,
  PHOTO_TOO_LARGE,
  TOO_LARGE,
  WRONG_TYPE,
} from "../pickedAttachment";
import { TICKET_ATTACHMENT_MAX_BYTES } from "@/app/lib/ticketAttachmentHint";

// A file the server would refuse is refused when it is picked, not after the
// message is sent: the reply would go out and the file would be lost.
describe("a picked ticket attachment", () => {
  beforeEach(() => fs.stat.mockReset());

  it("takes the API's types in any letter case", () => {
    for (const name of ["a.png", "LARGE-PHOTO.JPG", "b.jpeg", "c.gif", "d.webp", "e.PDF", "f.txt", "g.log"]) {
      expect(attachmentRefusal(name, 10), name).toBeNull();
    }
    for (const name of ["a.zip", "b.svg", "c.docx", "noext"]) {
      expect(attachmentRefusal(name, 10), name).toBe(WRONG_TYPE);
    }
  });

  it("refuses a file other than a photo over 1 MB, and lets a larger photo through to be made smaller", () => {
    expect(TICKET_ATTACHMENT_MAX_BYTES).toBe(1_000_000);
    expect(attachmentRefusal("a.pdf", TICKET_ATTACHMENT_MAX_BYTES)).toBeNull();
    expect(attachmentRefusal("a.pdf", TICKET_ATTACHMENT_MAX_BYTES + 1)).toBe(TOO_LARGE);
    expect(attachmentRefusal("a.gif", 2_000_000)).toBe(TOO_LARGE);
    expect(attachmentRefusal("too-big-over-5mb.jpg", 10_088_545)).toBeNull();
    expect(attachmentRefusal("huge.jpg", 41 * 1024 * 1024)).toBe(PHOTO_TOO_LARGE);
  });

  it("reads the size of the picked file", async () => {
    fs.stat.mockResolvedValueOnce({ size: 1_200_000 });
    expect(await pickedAttachmentRefusal("/d/report.pdf", "report.pdf")).toBe(TOO_LARGE);
    expect(fs.stat).toHaveBeenCalledWith("/d/report.pdf");
  });

  it("lists a file whose size cannot be read, for Rust to check when it is sent", async () => {
    fs.stat.mockRejectedValueOnce(new Error("forbidden path"));
    expect(await pickedAttachmentRefusal("/d/report.pdf", "report.pdf")).toBeNull();
  });

  it("refuses a wrong type without reading the file", async () => {
    expect(await pickedAttachmentRefusal("/d/logs.zip", "logs.zip")).toBe(WRONG_TYPE);
    expect(fs.stat).not.toHaveBeenCalled();
  });
});
