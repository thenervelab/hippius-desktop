"use client";

// The row menus of the Active Shares table: a file link's and a folder link's.

import { useAtomValue, useSetAtom } from "jotai";
import {
  BarChart3,
  Copy as CopyIcon,
  Loader2,
  MoreVertical,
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
import { Button } from "@/components/ui/button";

/**
 * Expiry presets offered in a live link's row menu, matching the create-time
 * chooser. Rendered as separate menu items rather than a nested submenu — the
 * `RowActionMenu` is a flat list, and four extra entries read better than a
 * bespoke nested control for a rarely-used action.
 */
const EXPIRY_ACTIONS: ReadonlyArray<{ label: string; ttl: ShareTtl }> = [
  { label: "Expire in 24 hours", ttl: "24h" },
  { label: "Expire in 7 days", ttl: "7d" },
  { label: "Expire in 30 days", ttl: "30d" },
  { label: "Never expire", ttl: "never" },
];

export function ActiveActionsCell({
  row,
  onCopy,
  onRevoke,
  onChangeExpiry,
  isBusy,
}: {
  row: ShareSummary;
  onCopy: (url: string | null) => void;
  onRevoke: (token: string) => void;
  onChangeExpiry: (token: string, ttl: ShareTtl) => void;
  isBusy: boolean;
}) {
  // Insights for a file link, once the server has them.
  const insightsEnabled = useAtomValue(shareInsightsEnabledAtom);
  const openInsights = useSetAtom(insightsSheetAtom);
  if (isBusy) {
    return (
      <div className="flex justify-center items-center h-8">
        <Loader2 className="size-4 animate-spin text-grey-40 dark:text-grey-dark-600" />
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
    ...EXPIRY_ACTIONS.map(({ label, ttl }) => ({
      icon: <RefreshCcw className="size-4" />,
      itemTitle: label,
      onItemClick: () => onChangeExpiry(row.shareToken, ttl),
    })),
    {
      icon: <Trash2 className="size-4" />,
      itemTitle: "Revoke",
      onItemClick: () => onRevoke(row.shareToken),
      variant: "destructive",
    },
  ];
  return <RowActionMenu items={items} />;
}

/**
 * Actions for a folder-share row, mirroring the file row's flat menu
 * (Copy, the expiry presets, Revoke) with the folder listing's extra
 * states: Copy is suppressed on dead rows even when the URL is locally
 * resolvable, the expiry presets are disabled on expired rows (the server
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
}: {
  row: FolderShareSummary;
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
    return (
      <div className="flex justify-center items-center h-8">
        <Loader2 className="size-4 animate-spin text-grey-40 dark:text-grey-dark-600" />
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
    ...EXPIRY_ACTIONS.map(({ label, ttl }) => ({
      icon: <RefreshCcw className="size-4" />,
      itemTitle: label,
      onItemClick: () => {
        if (plan.canChangeExpiry) onChangeExpiry(row.tokenHash, ttl);
      },
      disabled: !plan.canChangeExpiry,
      tooltip: plan.expiryTooltip,
    })),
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
  return <RowActionMenu items={items} />;
}

export function RowActionMenu({ items }: { items: ActionItem[] }) {
  return (
    <div className="flex justify-center items-center">
      <TableActionMenu dropdownTitle="" items={items}>
        <Button
          variant="ghost"
          size="auto"
          className="h-6 w-6 p-0 text-grey-50 dark:text-grey-dark-600 hover:text-grey-10 dark:hover:text-white action-menu-area"
        >
          <MoreVertical className="size-4" />
        </Button>
      </TableActionMenu>
    </div>
  );
}
