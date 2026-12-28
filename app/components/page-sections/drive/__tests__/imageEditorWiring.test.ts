// Source pin for Drive's "Edit image" item. `driveEntry.test` covers which
// rows offer it and `fileMenu.test` what the item does; this pins that every
// file menu builds it from the one helper, resolved against the folder the
// row is listed under (the same mistake `folderShareWiring` guards): a nested
// `Trips/Shot.png` resolved against the page's path would open a different
// file, or none.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const densified = (relativePath: string) => readFileSync(join(process.cwd(), relativePath), "utf8").replace(/\s+/g, "");

describe("Drive's Edit image item", () => {
  it("is gated by offersImageEditor and opens the clicked row's path", () => {
    const source = densified("app/components/page-sections/drive/fileMenuItems.tsx");
    const item = source.slice(source.indexOf("offersImageEditor("), source.indexOf("itemTitle:EDIT_IMAGE_LABEL") + 400);
    expect(item).toContain("cloudOnly:isCloudOnlyRow(file)");
    expect(item).toContain("memberDrive:options.memberDrive");
    expect(item).toContain("serverFileId:file.fileId");
    expect(item).toContain(
      "openFileInEditor(file.label,resolveRowRelativePath(options.basePath,file.actualFileName||file.name),",
    );
    // A picture only on the server is opened by its id and content hash.
    expect(item).toContain("{fileId:file.fileId,arionHash:file.arionCid}");
    expect(item).toContain(".catch((error)=>toast.error(tauriErrorMessage(error)))");
  });

  it("is offered in the row, card and right-click menus, each against its own folder", () => {
    const table = densified("app/components/page-sections/drive/files-table/useRowMenu.tsx");
    expect(table).toContain(
      "...editImageItems(file,{enabled:imageEditorEnabled,memberDrive:isMemberDriveLabel(file.label,memberDriveLabels),basePath:parentSubFolderPath??normalizedSubfolderPath,",
    );
    const card = densified("app/components/page-sections/drive/card-view/index.tsx");
    expect(card).toContain(
      "...editImageItems(file,{enabled:imageEditorEnabled,memberDrive:isMemberDriveLabel(file.label,memberDriveLabels),basePath:currentSubfolderPath??\"\",",
    );
    const contextMenu = densified("app/components/ui/context-menu/index.tsx");
    expect(contextMenu).toContain(
      "editImageItems(file,{enabled:imageEditorEnabled,memberDrive:isMemberDriveLabel(file.label,memberDriveLabels),basePath:basePath??\"\",",
    );
  });
});
