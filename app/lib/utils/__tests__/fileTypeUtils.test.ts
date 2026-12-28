// Pins the display-name truncation ladder and the icon mappings the file
// rows, card view, and viewer filmstrip all render from.

import { describe, it, expect } from "vitest";

import {
  DIRECTORY_SUFFIX,
  isDirectory,
  formatDisplayName,
  getFileIcon,
} from "@/app/lib/utils/fileTypeUtils";
import * as glyphs from "@/components/ui/icons/file-type-filled";
import type { FileTypes } from "@/lib/types/fileTypes";

describe("isDirectory", () => {
  it("recognises the ec-metadata suffix and nothing else", () => {
    expect(isDirectory(`photos${DIRECTORY_SUFFIX}`)).toBe(true);
    expect(isDirectory("photos")).toBe(false);
    expect(isDirectory("archive.zip")).toBe(false);
  });
});

describe("formatDisplayName", () => {
  it("strips the directory suffix", () => {
    expect(formatDisplayName(`photos${DIRECTORY_SUFFIX}`)).toBe("photos");
  });

  it("leaves short names untouched", () => {
    expect(formatDisplayName("IMG_0042.jpg")).toBe("IMG_0042.jpg");
  });

  it("truncates a long base name but keeps the extension", () => {
    const name = "a-very-long-holiday-photo-export.jpeg";
    const formatted = formatDisplayName(name);
    expect(formatted).toBe("a-very-lon...-export.jpeg");
  });

  it("keeps a long name whose base fits once the extension is split off", () => {
    // 21 chars total, 16-char base: over the limit only with the extension.
    expect(formatDisplayName("summer-vacation1.jpeg")).toBe("summer-vacation1.jpeg");
  });

  it("truncates the whole name when there is no usable extension", () => {
    // A trailing dot is not an extension; the plain head...tail cut applies.
    expect(formatDisplayName("a-very-long-name-without-extension.")).toBe(
      "a-very-lon...ension.",
    );
  });

  it("treats a leading dot as a dotfile, not an extension", () => {
    expect(formatDisplayName(".a-very-long-hidden-configuration")).toBe(
      ".a-very-lo...uration",
    );
  });
});

describe("getFileIcon", () => {
  it("folder wins over any file type", () => {
    expect(getFileIcon("image", true).icon).toBe(glyphs.FileTypeFolder);
  });

  it("maps every known type to its icon", () => {
    const expected: Array<[FileTypes, React.FC<Record<string, unknown>>]> = [
      ["video", glyphs.FileTypeVideo],
      ["audio", glyphs.FileTypeAudio],
      ["ec", glyphs.FileTypeEc],
      ["document", glyphs.FileTypeText],
      ["PDF", glyphs.FileTypePdf],
      ["PPT", glyphs.FileTypePpt],
      ["XLS", glyphs.FileTypeXls],
      ["code", glyphs.FileTypeCode],
      ["svg", glyphs.FileTypeSvg],
      ["doc", glyphs.FileTypeDoc],
      ["image", glyphs.FileTypeImage],
      ["archive", glyphs.FileTypeArchive],
      ["disk_image", glyphs.FileTypeDisk],
      ["markdown", glyphs.FileTypeText],
      ["sql", glyphs.FileTypeSql],
    ];
    for (const [type, icon] of expected) {
      expect(getFileIcon(type, false).icon, type).toBe(icon);
    }
  });

  it("keeps the svg icon legible in both themes", () => {
    // Its token is black in light and light grey in dark; a plain black
    // would be invisible on a dark row.
    expect(getFileIcon("svg", false).color).toBe("text-drive-type-svg");
  });

  it("falls back to the generic file icon for unknown types", () => {
    expect(getFileIcon(undefined, false).icon).toBe(glyphs.FileTypeText);
    expect(getFileIcon("audio", false).icon).not.toBe(glyphs.FileTypeText);
  });
});
