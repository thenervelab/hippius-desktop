"use client";

import type { FC } from "react";

import { Button } from "@/components/ui/button";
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
import StatusTypeBadge, {
  toStatusType,
} from "@/components/page-sections/billing/StatusTypeBadge";
import TransactionTypeBadge from "@/components/page-sections/billing/TransactionTypeBadge";
import useDriveSubscriptionHistory from "@/lib/hooks/api/useDriveSubscriptionHistory";
import { cn } from "@/lib/utils";



function formatDate(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return new Date(ms).toLocaleString(undefined, {
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    hour: "numeric",
    minute: "2-digit",
  });
}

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
    <section
      aria-labelledby="subscription-history-title"
      className={cn("flex w-full flex-col gap-3", className)}
    >
      <h2
        id="subscription-history-title"
        className="text-body-02 text-drive-text"
      >
        Billing history
      </h2>
      <div className="w-full overflow-hidden rounded-lg border border-drive-border bg-drive-surface shadow-bevel">
        {isLoading ? (
          <TableWrapper>
            <Table>
              <TBody>
                <SkeletonTableRow rows={4} columns={5} />
              </TBody>
            </Table>
          </TableWrapper>
        ) : isError && !data ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 px-4 py-6"
          >
            <p className="text-body-03 text-drive-text-muted">
              Couldn&apos;t load your billing history
            </p>
            <Button
              variant="secondary"
              size="compact"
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
          <TableWrapper>
            <Table>
              <THead>
                <Tr>
                  <Th>Plan</Th>
                  <Th className="w-32">Amount</Th>
                  <Th className="w-44">Paid with</Th>
                  <Th className="w-40">Status</Th>
                  <Th className="w-52">Date</Th>
                </Tr>
              </THead>
              <TBody>
                {rows.map((row) => (
                  <Tr key={row.id}>
                    <Td className="text-drive-text-menu">{row.description}</Td>
                    <Td className="text-drive-text-menu">${row.amount}</Td>
                    <Td>
                      <TransactionTypeBadge
                        type={
                          row.transaction_type === "card" ? "card" : "credits"
                        }
                      />
                    </Td>
                    <Td>
                      {/* `fallback` is the raw status: a state the badge has
                          no dot for still has to READ as something. An
                          empty Status cell looks like missing data. */}
                      <StatusTypeBadge
                        type={toStatusType(row.status)}
                        fallback={row.status}
                      />
                    </Td>
                    <Td className="text-drive-text-stat">
                      {formatDate(row.transaction_date)}
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          </TableWrapper>
        )}
      </div>
    </section>
  );
};

export default DriveSubscriptionHistory;
