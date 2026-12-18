"use client";

import type { FC } from "react";
import { Receipt } from "lucide-react";

import { Button } from "@/components/ui/button";
import PanelState from "@/components/ui/PanelState";
import { PanelSkeletonRows } from "@/components/ui/PanelSkeletonRows";
import {
  Table,
  TableWrapper,
  TBody,
  Td,
  Th,
  THead,
  Tr,
} from "@/components/ui/table";
import {
  PANEL_TABLE,
  PANEL_TABLE_CELL,
  PANEL_TABLE_HEADING,
  PANEL_TABLE_ROW,
  PANEL_TABLE_WRAPPER,
} from "@/components/ui/panelTable";
import StatusTypeBadge, {
  toStatusType,
} from "@/components/page-sections/billing/StatusTypeBadge";
import TransactionTypeBadge from "@/components/page-sections/billing/TransactionTypeBadge";
import useDriveSubscriptionHistory from "@/lib/hooks/api/useDriveSubscriptionHistory";
import { cn } from "@/lib/utils";
import { formatDate } from "@/app/lib/utils/formatters/formatDate";


/**
 * Every charge and change on the drive plan: the History tab of the page's
 * Payments card (which draws the box and the tabs around it). The same table
 * shape and pills as the app's other panel tables.
 */
const DriveSubscriptionHistory: FC<{ className?: string }> = ({
  className,
}) => {
  const { data, isLoading, isError, isFetching, refetch } =
    useDriveSubscriptionHistory();
  const rows = data ?? [];

  return (
    <div className={className}>
      {isLoading ? (
        // The headings over loading rows, so the rows never sit where they will be.
        <div aria-busy="true" aria-label="Loading billing history">
          <TableWrapper className={PANEL_TABLE_WRAPPER}>
            <Table className={PANEL_TABLE}>
              <HistoryHead />
              <TBody>
                <PanelSkeletonRows rows={4} columns={5} barInLast />
              </TBody>
            </Table>
          </TableWrapper>
        </div>
      ) : isError && !data ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 px-2.5 py-3"
        >
          <p className="text-body-03 text-drive-text-muted">
            Couldn&apos;t load your billing history
          </p>
          <Button
            variant="secondary"
            size="xs"
            onClick={() => void refetch()}
            disabled={isFetching}
          >
            Try again
          </Button>
        </div>
      ) : rows.length === 0 ? (
        <PanelState
          icon={<Receipt />}
          title="No plan charges yet"
          description="Charges, renewals and plan changes appear here."
        />
      ) : (
        <TableWrapper className={PANEL_TABLE_WRAPPER}>
          <Table className={PANEL_TABLE}>
            <HistoryHead />
            <TBody>
              {rows.map((row) => (
                <Tr key={row.id} className={PANEL_TABLE_ROW}>
                  <Td className={cn(PANEL_TABLE_CELL, "text-drive-text-menu")}>{row.description}</Td>
                  <Td className={cn(PANEL_TABLE_CELL, "text-drive-text-menu")}>${row.amount}</Td>
                  <Td className={PANEL_TABLE_CELL}>
                    <TransactionTypeBadge
                      type={
                        row.transaction_type === "card" ? "card" : "credits"
                      }
                    />
                  </Td>
                  <Td className={PANEL_TABLE_CELL}>
                    {/* `fallback` is the raw status: a state the badge has
                        no dot for still has to READ as something. An
                        empty Status cell looks like missing data. */}
                    <StatusTypeBadge
                      type={toStatusType(row.status)}
                      fallback={row.status}
                    />
                  </Td>
                  <Td className={cn(PANEL_TABLE_CELL, "text-drive-text-muted last:border-l")}>
                    {formatDate(row.transaction_date)}
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </TableWrapper>
      )}
    </div>
  );
};

export default DriveSubscriptionHistory;

/** The history's headings, the same while it loads. */
function HistoryHead() {
  return (
    <THead>
      <Tr>
        <Th className={PANEL_TABLE_HEADING}>Plan</Th>
        <Th className={cn(PANEL_TABLE_HEADING, "w-32")}>Amount</Th>
        <Th className={cn(PANEL_TABLE_HEADING, "w-44")}>Paid with</Th>
        <Th className={cn(PANEL_TABLE_HEADING, "w-40")}>Status</Th>
        <Th className={cn(PANEL_TABLE_HEADING, "w-52 last:border-l")}>Date</Th>
      </Tr>
    </THead>
  );
}
