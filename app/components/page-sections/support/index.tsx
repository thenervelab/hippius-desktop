"use client";

import React, { useState, useMemo, useRef, useEffect } from "react";
import { MessageSquare } from "lucide-react";
import { useAtom } from "jotai";
import { toast } from "sonner";
import {
  isRequestBlocked,
  plainErrorMessage,
} from "@/app/lib/utils/errorUtils";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";

import TicketsTable from "./TicketsTable";
import CreateTicketModal, {
  CreateTicketData,
  CreateTicketModalRef,
} from "./CreateTicketModal";
import { useWalletAuth } from "@/lib/wallet-auth-context";
import { ticketPanelTargetAtom } from "@/app/lib/global-atoms/sidePanelAtoms";
import FolderSearch from "@/components/page-sections/drive/FolderSearch";
import Panel, { PanelRefresh } from "../../ui/Panel";
import useCreateSupportTicket from "@/app/lib/hooks/useCreateSupportTicket";
import useUploadTicketAttachment from "@/app/lib/hooks/useUploadTicketAttachment";
import useSupportTickets, {
  SupportTicket,
} from "@/app/lib/hooks/useSupportTickets";
import useUpdateSupportTicket from "@/app/lib/hooks/useUpdateSupportTicket";
import { Button } from "@/components/ui/button";
import HelpLinks from "./HelpLinks";
import ConfirmModal from "./SupportConfirmModal";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { DRIVE_ORIGIN } from "@/app/lib/driveOrigin";
import { ticketsToolbar, ticketsView, TICKET_FILTER_OPTIONS, type TicketFilter } from "./ticketsView";
import { logsNotAttachedDescription } from "./logsNotAttached";

// Single-page tickets fetch — the help-and-support page now lists all
// tickets in one shot rather than paginating. 1000 is a safe ceiling
// for any realistic user; the backend caps far below this in practice.
const ALL_TICKETS_LIMIT = 1000;

const Support: React.FC = () => {
  const { oauthSession, polkadotAddress } = useWalletAuth();
  const createTicketModalRef = useRef<CreateTicketModalRef>(null);

  const [searchTerm, setSearchTerm] = useState("");
  const [debouncedSearchTerm, setDebouncedSearchTerm] = useState("");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isCloseModalOpen, setIsCloseModalOpen] = useState(false);
  const [openTicket, setOpenTicket] = useAtom(ticketPanelTargetAtom);
  // The panel is beside every page, so leaving Help closes its ticket.
  useEffect(() => () => setOpenTicket(null), [setOpenTicket]);
  const [ticketToClose, setTicketToClose] = useState<SupportTicket | null>(
    null
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  // A security check in front of the API refused the last create. The form
  // says so in place and keeps what was typed.
  const [createBlocked, setCreateBlocked] = useState(false);
  // The ticket was created but its file was not attached: the form stays
  // open on it, saying why, with Try again and Remove.
  const [attachmentFailure, setAttachmentFailure] = useState<{
    ticketId: string;
    messageId: string | null;
    token: string;
    error: string;
  } | null>(null);

  // Debounce search term with 500ms delay
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearchTerm(searchTerm);
    }, 500);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  const { data, isLoading, error, refetch, isRefetching } = useSupportTickets({
    page: 1,
    limit: ALL_TICKETS_LIMIT,
    search: debouncedSearchTerm,
  });

  // What happened is said where a ticket is sent, below.
  const { mutate: createTicket } = useCreateSupportTicket();

  const { mutateAsync: uploadAttachment } = useUploadTicketAttachment();

  const { mutate: updateTicket, isPending: isUpdating } =
    useUpdateSupportTicket({
      onSuccess: (_, { id }) => {
        toast.success("Ticket closed");
        // The open panel holds the ticket as it was when it was opened.
        if (openTicket?.id === id) setOpenTicket({ ...openTicket, status: "closed" });
        setIsCloseModalOpen(false);
        setTicketToClose(null);
        refetch();
      },
      onError: (error) => {
        toast.error(error.message || "Failed to close ticket");
      },
    });

  // Open first, then in progress, then resolved, then closed, unless a
  // column header picks another order; the filter keeps the ones asked for.
  const [filter, setFilter] = useState<TicketFilter>("all");
  const visibleTickets = useMemo(() => ticketsView(data?.results ?? [], filter), [data?.results, filter]);

  const handleCreateTicket = () => {
    setIsModalOpen(true);
  };

  const handleSubmitTicket = async (ticketData: CreateTicketData) => {
    const { attachment, includeLogs, ...ticketPayload } = ticketData;

    setIsSubmitting(true);
    setCreateBlocked(false);

    // Create the ticket, then run the optional post-create steps (image
    // attachment, log bundle) against its first message. Both attachment and
    // no-attachment flows share this single path.
    createTicket(
      {
        ...ticketPayload,
        resource_type: "",
        resource_id: "",
      },
      {
        onSuccess: async (ticket) => {
          const firstMessageId = ticket.messages?.[0]?.id;

          // User-selected image attachment. A failure here IS surfaced — the
          // user explicitly attached a file and expects it to arrive.
          let attachmentError: string | null = null;
          if (attachment) {
            if (firstMessageId == null) {
              attachmentError =
                "The ticket has no message to attach this to. Open the ticket and attach it to a reply.";
            } else {
              try {
                await uploadAttachment({
                  ticket_id: ticket.id.toString(),
                  message_id: firstMessageId.toString(),
                  attachment: attachment.token,
                });
              } catch (error) {
                attachmentError = plainErrorMessage(
                  error,
                  "The file couldn't be attached. Try again."
                );
              }
            }
          }

          // Best-effort log bundle. Business logic (resolving the target
          // message, bundling, redaction, upload) lives in the
          // `attach_logs_to_ticket` Rust command. A failure must not fail the
          // ticket — but it MUST be visible: the user ticked a box saying logs
          // would be sent, and support's whole diagnostic path depends on them
          // arriving. This used to be a bare `console.warn`, so a failed upload
          // was invisible to the user, to support, and to the log file itself.
          //
          // Note this deliberately does NOT depend on `firstMessageId`. The
          // create response does not guarantee a `messages` array, and gating
          // on it meant the bundle was silently skipped whenever it was absent.
          let logsFailed = false;
          let logsError: unknown = null;
          if (includeLogs && polkadotAddress) {
            try {
              await invoke("attach_logs_to_ticket", {
                accountId: polkadotAddress,
                ticketId: ticket.id.toString(),
              });
            } catch (error) {
              logsFailed = true;
              logsError = error;
              console.warn("Failed to attach logs to support ticket", error);
            }
          }

          setIsSubmitting(false);
          if (attachment && attachmentError) {
            // Kept open on the file, with why, to try again or remove.
            setAttachmentFailure({
              ticketId: ticket.id.toString(),
              messageId: firstMessageId == null ? null : firstMessageId.toString(),
              token: attachment.token,
              error: attachmentError,
            });
          } else {
            setIsModalOpen(false);
            createTicketModalRef.current?.resetForm();
            toast.success("Ticket created");
          }
          // Reported after the ticket's own outcome so the primary result reads
          // first: the ticket did succeed, only the logs did not.
          if (logsFailed) {
            toast.warning("Application logs could not be attached", {
              description: logsNotAttachedDescription(logsError),
            });
          }
          refetch();
        },
        onError: (error) => {
          setIsSubmitting(false);
          // Usually text the check reads as an attack: pasted log lines,
          // file paths or code. Logs travel as a file, never in this request.
          if (isRequestBlocked(error)) {
            setCreateBlocked(true);
            return;
          }
          toast.error(plainErrorMessage(error, "Failed to create ticket"));
        },
      }
    );
  };

  const finishCreatedTicket = () => {
    setAttachmentFailure(null);
    setIsModalOpen(false);
    createTicketModalRef.current?.resetForm();
    toast.success("Ticket created");
  };

  const handleRetryTicketAttachment = async () => {
    if (!attachmentFailure?.messageId) return;
    setIsSubmitting(true);
    try {
      await uploadAttachment({
        ticket_id: attachmentFailure.ticketId,
        message_id: attachmentFailure.messageId,
        attachment: attachmentFailure.token,
      });
      finishCreatedTicket();
      refetch();
    } catch (error) {
      setAttachmentFailure({
        ...attachmentFailure,
        error: plainErrorMessage(error, "The file couldn't be attached. Try again."),
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRefresh = () => {
    refetch();
  };


  const handleCloseTicket = (ticket: SupportTicket) => {
    setTicketToClose(ticket);
    setIsCloseModalOpen(true);
  };

  const handleConfirmCloseTicket = () => {
    if (ticketToClose) {
      updateTicket({
        id: ticketToClose.id,
        status: "closed",
      });
    }
  };

  const handleCancelCloseTicket = () => {
    setIsCloseModalOpen(false);
    setTicketToClose(null);
  };

  // With no ticket yet, the list's own empty state offers the first one.
  const isFiltered = filter !== "all" || debouncedSearchTerm.trim() !== "";
  const toolbar = ticketsToolbar({
    ticketCount: data?.results?.length ?? 0,
    isLoading,
    isError: Boolean(error),
    isFiltered,
  });

  // Check if user is logged in with mnemonic (access key)
  const isAccessKeyLogin = oauthSession?.provider === "mnemonic";
  const showGate = isAccessKeyLogin;

  return (
    <>
      {showGate ? (
        <AccessKeyLoginGate />
      ) : (
        <div className="flex w-full flex-col gap-3.5 px-3 pb-10">
          <h1 className="sr-only">Help</h1>

          <HelpLinks />

          <Panel
            label="Your tickets"
            icon={<MessageSquare />}
            action={
              <>
                {toolbar.searchAndFilter && (
                  <FolderSearch value={searchTerm} onChange={setSearchTerm} placeholder="Search tickets" />
                )}
                {/* Kept with no ticket: one opened on the web shows up here. */}
                <PanelRefresh refetching={isRefetching} onClick={handleRefresh} ariaLabel="Refresh tickets" />
                {toolbar.searchAndFilter && (
                  <SegmentedControl
                    ariaLabel="Show tickets"
                    size="compact"
                    options={TICKET_FILTER_OPTIONS}
                    value={filter}
                    onChange={setFilter}
                  />
                )}
                {toolbar.newTicket && (
                  <Button variant="secondary" size="xs" onClick={handleCreateTicket}>
                    + New ticket
                  </Button>
                )}
              </>
            }
          >
            <TicketsTable
              data={visibleTickets}
              isLoading={isLoading}
              isError={!!error}
              isRefreshing={isRefetching}
              openTicketId={openTicket?.id ?? null}
              onViewMessages={setOpenTicket}
              onCloseTicket={handleCloseTicket}
              onCreateTicket={handleCreateTicket}
              onRetry={() => void refetch()}
              isFiltered={isFiltered}
            />
          </Panel>
        </div>
      )}

      {/* Create Ticket Modal */}
      <CreateTicketModal
        ref={createTicketModalRef}
        open={isModalOpen}
        onClose={() => {
          setIsModalOpen(false);
          setCreateBlocked(false);
          setAttachmentFailure(null);
        }}
        onSubmit={handleSubmitTicket}
        isLoading={isSubmitting}
        blocked={createBlocked}
        attachmentFailure={attachmentFailure?.error ?? null}
        canRetryAttachment={Boolean(attachmentFailure?.messageId)}
        onRetryAttachment={handleRetryTicketAttachment}
        onSkipAttachment={finishCreatedTicket}
      />

      {/* Close Ticket Confirmation Modal */}
      <ConfirmModal
        open={isCloseModalOpen}
        title="Close ticket"
        description={
          <>
            <span className="text-drive-text">{ticketToClose?.subject}</span> will
            be closed. You can&apos;t open it again.
          </>
        }
        loading={isUpdating}
        onConfirm={handleConfirmCloseTicket}
        onCancel={handleCancelCloseTicket}
        confirmText={isUpdating ? "Closing..." : "Close ticket"}
        cancelText="Cancel"
      />
    </>
  );
};

export default Support;

/** Where the Drive web app adds a sign-in method to an account. */
export const SIGN_IN_METHODS_URL = `${DRIVE_ORIGIN}/settings?section=sign-in-methods#sign-in-methods`;

// Tickets belong to a provider sign-in. An account signed in with an access
// key gets the docs, community and status first, as everyone does, then a
// card that says how to open a ticket, as the Drive web app has it.
const AccessKeyLoginGate: React.FC = () => (
  <div className="flex w-full flex-col gap-3.5 px-3 pb-10">
    <h1 className="sr-only">Help</h1>
    <HelpLinks />
    <section
      aria-labelledby="tickets-heading"
      className="flex flex-col items-start gap-3 rounded-panel border border-drive-border bg-drive-surface p-4 shadow-bevel sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex min-w-0 flex-col gap-1">
        <h2 id="tickets-heading" className="text-body-02 text-drive-text">
          Tickets need a Google, Apple or GitHub sign-in
        </h2>
        <p className="text-body-03 text-drive-text-muted">
          Add one to this account, then sign in with it to open a ticket.
        </p>
      </div>
      <Button variant="secondary" size="compact" onClick={() => void openUrl(SIGN_IN_METHODS_URL)}>
        Add a sign-in method
      </Button>
    </section>
  </div>
);
