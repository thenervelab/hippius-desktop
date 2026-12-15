import React, { useState } from "react";

import TableActionMenu, {
  type ActionItem,
} from "@/app/components/ui/alt-table/TableActionMenu";

const NO_ITEMS: ActionItem[] = [];

/**
 * A top-level row's three-dots menu, its items built when it opens.
 *
 * `DriveFileRow` is memoized on the row's file, so a row is not re-rendered
 * when something else its menu depends on changes: the share listing
 * arriving after the rows (Copy link, View insights) or the app unlocking.
 * Building the items at open time reads the table's latest snapshot instead
 * of the one the row last rendered with.
 */
export default function RowActionMenu({
  buildItems,
  children,
}: {
  buildItems: () => ActionItem[];
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <TableActionMenu
      fileMenu
      dropdownTitle=""
      items={open ? buildItems() : NO_ITEMS}
      open={open}
      onOpenChange={setOpen}
    >
      {children}
    </TableActionMenu>
  );
}
