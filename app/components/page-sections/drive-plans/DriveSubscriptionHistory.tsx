"use client";

import type { FC } from "react";
import { Receipt } from "lucide-react";

import { Button } from "@/components/ui/button";
import Panel from "@/components/ui/Panel";
import NoEntriesFound from "@/components/ui/NoEntriesFound";
import {
  SkeletonTableRow,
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
 * Every charge and change on the drive plan, under the plans themselves.
 * The same table shape and pills Billing draws, so the two ledgers read as
 * one system.
 */
const DriveSubscriptionHistory: FC<{ className?: string }> = ({
  className,
}) => {
  const { data, isLoading, isError, isFetching, refetch } =
    useDriveSubscriptionHistory();
  const rows = data ?? [];

  return (
    <Panel label="Billing history" icon={<Receipt />} className={className}>
      {isLoading ? (
        <TableWrapper className="rounded-none border-0 bg-transparent">
          <Table>
            <TBody>
              <SkeletonTableRow rows={4} columns={5} showBorders={false} />
            </TBody>
          </Table>
        </TableWrapper>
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
        <div className="py-8">
          <NoEntriesFound
            title="No plan charges yet"
            description="Charges, renewals and plan changes appear here."
          />
        </div>
      ) : (
        <TableWrapper className={PANEL_TABLE_WRAPPER}>
          <Table className={PANEL_TABLE}>
            <THead>
              <Tr>
                <Th className={PANEL_TABLE_HEADING}>Plan</Th>
                <Th className={cn(PANEL_TABLE_HEADING, "w-32")}>Amount</Th>
                <Th className={cn(PANEL_TABLE_HEADING, "w-44")}>Paid with</Th>
                <Th className={cn(PANEL_TABLE_HEADING, "w-40")}>Status</Th>
                <Th className={cn(PANEL_TABLE_HEADING, "w-52")}>Date</Th>
              </Tr>
            </THead>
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
                  <Td className={cn(PANEL_TABLE_CELL, "text-drive-text-muted")}>
                    {formatDate(row.transaction_date)}
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </TableWrapper>
      )}
    </Panel>
  );
};

export default DriveSubscriptionHistory;
