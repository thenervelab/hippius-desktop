"use client";

import { useState, type FC } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Download, FileText, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import IconButton from "@/components/ui/IconButton";
import PanelState from "@/components/ui/PanelState";
import StatusPill from "@/components/ui/StatusPill";
import { Pagination, Table, TableWrapper, TBody, Td, Th, THead, Tr } from "@/components/ui/table";
import { PanelSkeletonRows } from "@/components/ui/PanelSkeletonRows";
import {
  PANEL_TABLE,
  PANEL_TABLE_CELL,
  PANEL_TABLE_HEADING,
  PANEL_TABLE_ROW,
  PANEL_TABLE_WRAPPER,
} from "@/components/ui/panelTable";
import { useInvokeQuery } from "@/lib/hooks/api/useInvokeQuery";
import { useWalletAuth } from "@/lib/wallet-auth-context";
import { cn } from "@/lib/utils";

export const INVOICES_PAGE_SIZE = 10;

/** An invoice or credit note, as the API serves it (Drive web's `Invoice`). */
export interface Invoice {
  id: number;
  number: string;
  kind: "invoice" | "credit_note" | string;
  issued_at: string;
  currency: string;
  lines: { description: string }[];
  total: string;
  corrects_number?: string | null;
}

interface InvoicePage {
  results: Invoice[];
  count: number;
}

/** The total in its currency; a credit note always negative. */
export function formatInvoiceTotal(invoice: Pick<Invoice, "kind" | "total" | "currency">): string {
  const value = Number(invoice.total);
  const signed = invoice.kind === "credit_note" ? -Math.abs(value) : value;
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: invoice.currency || "USD" }).format(signed);
  } catch {
    return `${signed.toFixed(2)} ${invoice.currency}`;
  }
}

/** The first line's description, on one line. */
export function invoiceDescription(invoice: Pick<Invoice, "lines">): string {
  return (invoice.lines[0]?.description ?? "").split("\n")[0].trim();
}

/** Where the save dialog opens: Downloads, named for the invoice. */
async function defaultSavePath(name: string): Promise<string> {
  try {
    const { downloadDir, join } = await import("@tauri-apps/api/path");
    return await join(await downloadDir(), name);
  } catch {
    return name;
  }
}

/**
 * The Invoices tab: the account's invoices and credit notes a page at a
 * time, each with its PDF, saved where the person chooses. Drive web's tab.
 */
const Invoices: FC = () => {
  const { polkadotAddress } = useWalletAuth();
  const [page, setPage] = useState(1);
  const [savingId, setSavingId] = useState<number | null>(null);
  const { data, isLoading, isError, isFetching, refetch } = useInvokeQuery<InvoicePage>({
    command: "get_invoices",
    queryKey: (addr) => ["invoices", addr, page],
    params: (accountId) => ({ accountId, page, pageSize: INVOICES_PAGE_SIZE }),
    options: { placeholderData: (previous) => previous },
  });

  const save = async (invoice: Invoice) => {
    if (!polkadotAddress) return;
    const { save: saveDialog } = await import("@tauri-apps/plugin-dialog");
    const destination = await saveDialog({
      defaultPath: await defaultSavePath(`${invoice.number}.pdf`),
      filters: [{ name: "PDF", extensions: ["pdf"] }],
    });
    if (!destination) return;
    setSavingId(invoice.id);
    try {
      await invoke("save_invoice_pdf", { accountId: polkadotAddress, invoiceId: invoice.id, destination });
      toast.success(`Saved ${invoice.number}.pdf`);
    } catch (e) {
      const kind = (e as { kind?: unknown } | null)?.kind;
      const message = (e as { message?: unknown } | null)?.message;
      toast.error(kind === "Validation" && typeof message === "string" ? message : `Could not save ${invoice.number}. Try again.`);
    } finally {
      setSavingId(null);
    }
  };

  if (isError && !data) {
    return (
      <div role="alert" className="flex flex-wrap items-center justify-between gap-3 border-t border-drive-border px-4 py-3">
        <p className="text-body-03 text-drive-text-muted">Couldn&apos;t load your invoices</p>
        <Button variant="secondary" size="xs" onClick={() => void refetch()} disabled={isFetching}>
          Try again
        </Button>
      </div>
    );
  }
  if (isLoading || !data) {
    // The headings over loading rows, so the rows never sit where they will be.
    return (
      <div aria-busy="true" aria-label="Loading invoices">
        <TableWrapper className={PANEL_TABLE_WRAPPER}>
          <Table className={PANEL_TABLE}>
            <InvoicesHead />
            <TBody>
              <PanelSkeletonRows rows={4} columns={5} />
            </TBody>
          </Table>
        </TableWrapper>
      </div>
    );
  }
  if (!data.results.length && page === 1) {
    return (
      <PanelState
        icon={<FileText />}
        title="No invoices yet"
        description="An invoice is issued for every payment, and appears here."
      />
    );
  }

  const totalPages = Math.max(1, Math.ceil(data.count / INVOICES_PAGE_SIZE));
  return (
    <>
      <TableWrapper className={PANEL_TABLE_WRAPPER}>
        <Table className={PANEL_TABLE}>
          <InvoicesHead />
          <TBody>
            {data.results.map((invoice) => (
              <Tr key={invoice.id} className={PANEL_TABLE_ROW}>
                <Td className={cn(PANEL_TABLE_CELL, "font-mono text-[12px] text-drive-text-account")}>{invoice.number}</Td>
                <Td className={cn(PANEL_TABLE_CELL, "max-w-[280px] truncate text-drive-text-menu")}>{invoiceDescription(invoice)}</Td>
                <Td className={cn(PANEL_TABLE_CELL, "tabular-nums text-drive-text-menu")}>{formatInvoiceTotal(invoice)}</Td>
                <Td className={PANEL_TABLE_CELL}>
                  {/* An invoice is issued once a payment has gone through;
                      a credit note gives money back. */}
                  {invoice.kind === "credit_note" ? (
                    <span
                      className="inline-flex h-5 items-center rounded-full bg-drive-muted px-[7px] text-[10px] font-semibold leading-none text-drive-text-muted"
                      title={invoice.corrects_number ? `Reverses ${invoice.corrects_number}` : undefined}
                    >
                      Credit note
                    </span>
                  ) : (
                    <StatusPill state={{ kind: "synced" }} label="Paid" />
                  )}
                </Td>
                <Td className={cn(PANEL_TABLE_CELL, "text-right")}>
                  <IconButton
                    variant="ghost"
                    size="xs"
                    label={`Download ${invoice.number} as PDF`}
                    disabled={savingId !== null}
                    onClick={() => void save(invoice)}
                  >
                    {savingId === invoice.id ? <Loader2 className="animate-spin" /> : <Download />}
                  </IconButton>
                </Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      </TableWrapper>
      {data.count > INVOICES_PAGE_SIZE ? (
        <div className="border-t border-drive-border px-4 py-2">
          <Pagination
            currentPage={page}
            totalPages={totalPages}
            setPage={setPage}
            totalCount={data.count}
            pageSize={INVOICES_PAGE_SIZE}
          />
        </div>
      ) : null}
    </>
  );
};

export default Invoices;

/** The invoice list's headings, the same while it loads. */
function InvoicesHead() {
  return (
    <THead>
      <Tr>
        <Th className={cn(PANEL_TABLE_HEADING, "w-40")}>Invoice</Th>
        <Th className={PANEL_TABLE_HEADING}>Item and period</Th>
        <Th className={cn(PANEL_TABLE_HEADING, "w-32")}>Amount</Th>
        <Th className={cn(PANEL_TABLE_HEADING, "w-36")}>Status</Th>
        <Th className={cn(PANEL_TABLE_HEADING, "w-12")}>
          <span className="sr-only">PDF</span>
        </Th>
      </Tr>
    </THead>
  );
}
