"use client";

// The row menus of the Active Shares table: a file link's and a folder link's.

import { useAtomValue, useSetAtom } from "jotai";
import {
  BarChart3,
  Clock,
  Copy as CopyIcon,
  Loader2,
  RefreshCcw,
  Trash2,
} from "lucide-react";

import { folderShareRowPlan, OLD_LINK_TOOLTIP } from "@/app/(pages)/shares/shareRowDisplay";
import TableActionMenu, {
  type ActionItem,
} from "@/app/components/ui/alt-table/TableActionMenu";
import { insightsSheetAtom, shareInsightsEnabledAtom } from "@/app/lib/global-atoms/sharesAtoms";
import type { FolderShareSummary, ShareSummary, ShareTtl } from "@/app/lib/tauri/shares";
import { VIEW_INSIGHTS_LABEL } from "@/components/page-sections/drive/useCaptureInsightsItem";
import { RowMenuButton } from "@/components/page-sections/drive/files-table/rowCells";
import PointerMenu from "@/components/ui/context-menu/PointerMenu";

/**
 * Where a right-click opened the row's menu, in viewport coordinates. Given,
 * the row's menu opens there instead of drawing its three dots.
 */
export type RowMenuAt = { x: number; y: number; onClose: () => void };

/** The expiries a live link can be given, as in the Share link dialog. */
const EXPIRY_ACTIONS: ReadonlyArray<{ label: string; ttl: ShareTtl }> = [
  { label: "Never", ttl: "never" },
  { label: "1 day", ttl: "24h" },
  { label: "7 days", ttl: "7d" },
  { label: "30 days", ttl: "30d" },
];

/** "Change expiry", opening the choices beside the menu. */
function expiryItem(onChange: (ttl: ShareTtl) => void): ActionItem {
  return {
    icon: <Clock className="size-4" />,
    itemTitle: "Change expiry",
    children: EXPIRY_ACTIONS.map(({ label, ttl }) => ({
      icon: null,
      itemTitle: label,
      onItemClick: () => onChange(ttl),
    })),
  };
}

export function ActiveActionsCell({
  row,
  onCopy,
  onRevoke,
  onChangeExpiry,
  isBusy,
  menuAt,
}: {
  row: ShareSummary;
  onCopy: (url: string | null) => void;
  onRevoke: (token: string) => void;
  onChangeExpiry: (token: string, ttl: ShareTtl) => void;
  isBusy: boolean;
  menuAt?: RowMenuAt;
}) {
  // Insights for a file link, once the server has them.
  const insightsEnabled = useAtomValue(shareInsightsEnabledAtom);
  const openInsights = useSetAtom(insightsSheetAtom);
  if (isBusy) {
    return menuAt ? null : (
      <div className="flex justify-center items-center h-8">
        <Loader2 className="size-4 animate-spin text-drive-text-muted" aria-label="Working" />
      </div>
    );
  }

  const items: ActionItem[] = [
    ...(insightsEnabled
      ? [
          {
            icon: <BarChart3 className="size-4" />,
            itemTitle: VIEW_INSIGHTS_LABEL,
            onItemClick: () => openInsights({ shareToken: row.shareToken, fileName: row.filename }),
          },
        ]
      : []),
    {
      icon: <CopyIcon className="size-4" />,
      itemTitle: "Copy link",
      onItemClick: () => onCopy(row.shareUrl),
      disabled: !row.shareUrl,
      tooltip: row.shareUrl
        ? row.isPrivate
          ? "This link needs the password you set when you created it."
          : undefined
        : "The link can only be copied from the device that created it.",
    },
    // Expiry is the only mutable property of a live link. There is
    // deliberately no "change password" action: the server holds no key
    // material and this device does not keep a private share's raw key, so a
    // different password means revoking and re-sharing.
    expiryItem((ttl) => onChangeExpiry(row.shareToken, ttl)),
    {
      icon: <Trash2 className="size-4" />,
      itemTitle: "Revoke",
      onItemClick: () => onRevoke(row.shareToken),
      variant: "destructive",
    },
  ];
  return <RowActionMenu name={row.filename} items={items} menuAt={menuAt} />;
}

/**
 * Actions for a folder-share row, mirroring the file row's flat menu
 * (Copy, Change expiry, Revoke) with the folder listing's extra
 * states: Copy is suppressed on dead rows even when the URL is locally
 * resolvable, Change expiry is disabled on expired rows (the server
 * PATCH 404s them), and revoke/expiry are disabled — with the console's
 * honest tooltips — on rows minted on another device.
 */
export function FolderActionsCell({
  row,
  onCopy,
  onRevoke,
  onChangeExpiry,
  onReshare,
  isBusy,
  canActByHash,
  onViewInsights,
  menuAt,
}: {
  row: FolderShareSummary;
  menuAt?: RowMenuAt;
  /** Opens the folder link's Insights; absent on a server without them. */
  onViewInsights?: () => void;
  onCopy: (url: string | null) => void;
  /** Replace a link that carries the drive key; offered per `canReshare`. */
  onReshare: (tokenHash: string) => void;
  /** Keyed by `tokenHash`, which every row has — `shareToken` is null for a
   *  row this device did not mint, and those are now actionable too. */
  onRevoke: (tokenHash: string) => void;
  onChangeExpiry: (tokenHash: string, ttl: ShareTtl) => void;
  isBusy: boolean;
  canActByHash: boolean;
}) {
  if (isBusy) {
    return menuAt ? null : (
      <div className="flex justify-center items-center h-8">
        <Loader2 className="size-4 animate-spin text-drive-text-muted" aria-label="Working" />
      </div>
    );
  }

  const plan = folderShareRowPlan(row, undefined, canActByHash);

  const items: ActionItem[] = [
    ...(onViewInsights
      ? [
          {
            icon: <BarChart3 className="size-4" />,
            itemTitle: VIEW_INSIGHTS_LABEL,
            onItemClick: onViewInsights,
          },
        ]
      : []),
    {
      icon: <CopyIcon className="size-4" />,
      itemTitle: "Copy link",
      onItemClick: () => {
        if (plan.canCopy) onCopy(row.shareUrl);
      },
      disabled: !plan.canCopy,
      tooltip: plan.canCopy
        ? row.isPrivate
          ? "This link needs the password you set when you created it."
          : undefined
        : plan.copyTooltip,
    },
    ...(plan.canReshare
      ? [
          {
            icon: <RefreshCcw className="size-4" />,
            itemTitle: "Reshare with a safer link",
            onItemClick: () => onReshare(row.tokenHash),
            tooltip: OLD_LINK_TOOLTIP,
          },
        ]
      : []),
    plan.canChangeExpiry
      ? expiryItem((ttl) => onChangeExpiry(row.tokenHash, ttl))
      : {
          icon: <Clock className="size-4" />,
          itemTitle: "Change expiry",
          disabled: true,
          tooltip: plan.expiryTooltip,
        },
    {
      icon: <Trash2 className="size-4" />,
      itemTitle: "Revoke",
      onItemClick: () => {
        if (plan.canRevoke) onRevoke(row.tokenHash);
      },
      disabled: !plan.canRevoke,
      tooltip: plan.revokeTooltip,
      variant: "destructive",
    },
  ];
  return <RowActionMenu name={row.displayName} items={items} menuAt={menuAt} />;
}

/**
 * The row's three dots, shown as the files table shows them, or the same menu
 * at the pointer after a right-click (`menuAt`). `name` is the link's, for a
 * screen reader.
 */
export function RowActionMenu({ name, items, menuAt }: { name: string; items: ActionItem[]; menuAt?: RowMenuAt }) {
  if (menuAt) {
    return <PointerMenu x={menuAt.x} y={menuAt.y} label={name} items={items} onClose={menuAt.onClose} />;
  }
  return (
    <div className="flex justify-center items-center">
      <TableActionMenu dropdownTitle="" items={items}>
        <RowMenuButton name={name} />
      </TableActionMenu>
    </div>
  );
}
