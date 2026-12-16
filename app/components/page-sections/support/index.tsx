"use client";

import React, { useState, useMemo, useRef, useEffect } from "react";
import { toast } from "sonner";
import { errorMessage } from "@/app/lib/utils/errorUtils";
import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";

import TicketsTable from "./TicketsTable";
import CreateTicketModal, {
  CreateTicketData,
  CreateTicketModalRef,
} from "./CreateTicketModal";
import { useWalletAuth } from "@/lib/wallet-auth-context";
import TicketMessagesDialog from "./TicketMessagesDialog";
import { RefreshButton, SearchInput } from "../../ui";
import useCreateSupportTicket from "@/app/lib/hooks/useCreateSupportTicket";
import useUploadTicketAttachment from "@/app/lib/hooks/useUploadTicketAttachment";
import useSupportTickets, {
  SupportTicket,
} from "@/app/lib/hooks/useSupportTickets";
import useUpdateSupportTicket from "@/app/lib/hooks/useUpdateSupportTicket";
import { Button } from "@/components/ui/button";
import HelpLinks from "./HelpLinks";
import ConfirmModal from "./SupportConfirmModal";
import { AuthCard, AuthLegal } from "../../auth/AuthCard";
import { OAuthButtonsGroup } from "../../auth/OAuthButtons";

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
  const [isMessagesDialogOpen, setIsMessagesDialogOpen] = useState(false);
  const [selectedTicket, setSelectedTicket] = useState<SupportTicket | null>(
    null
  );
  const [ticketToClose, setTicketToClose] = useState<SupportTicket | null>(
    null
  );
  const [isSubmitting, setIsSubmitting] = useState(false);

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

  const { mutate: createTicket } = useCreateSupportTicket({
    onSuccess: () => {
      // Don't show success here, will be shown after attachment upload if needed
    },
    onError: (error) => {
      toast.error(error.message || "Failed to create ticket");
    },
  });

  const { mutateAsync: uploadAttachment } = useUploadTicketAttachment();

  const { mutate: updateTicket, isPending: isUpdating } =
    useUpdateSupportTicket({
      onSuccess: () => {
        toast.success("Ticket closed successfully!");
        setIsCloseModalOpen(false);
        setTicketToClose(null);
        refetch();
      },
      onError: (error) => {
        toast.error(error.message || "Failed to close ticket");
      },
    });

  // Sort tickets by status: open > in progress > closed > resolved
  const sortedTickets = useMemo(() => {
    if (!data?.results) return [];

    // Bubble the most actionable tickets to the top: Open (needs first
    // staff response) → Pending (in flight) → Resolved (done well) →
    // Closed (archived). in_progress is kept at the Pending slot so any
    // legacy rows interleave sensibly.
    const statusOrder: { [key: string]: number } = {
      open: 0,
      pending: 1,
      in_progress: 1,
      resolved: 2,
      closed: 3,
    };

    return [...data.results].sort((a, b) => {
      const statusA = statusOrder[a.status.toLowerCase()] ?? 999;
      const statusB = statusOrder[b.status.toLowerCase()] ?? 999;
      return statusA - statusB;
    });
  }, [data?.results]);

  const handleCreateTicket = () => {
    setIsModalOpen(true);
  };

  const handleSubmitTicket = async (ticketData: CreateTicketData) => {
    const { attachment, includeLogs, ...ticketPayload } = ticketData;

    setIsSubmitting(true);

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
              attachmentError = "No message ID available in ticket response";
            } else {
              try {
                await uploadAttachment({
                  ticket_id: ticket.id.toString(),
                  message_id: firstMessageId.toString(),
                  attachment: attachment.token,
                });
              } catch (error) {
                attachmentError = errorMessage(error);
              }
            }
          }

          // Best-effort log bundle. Business logic (resolving the target
          // message, bundling, redaction, zip, upload) lives in the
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
          if (includeLogs && polkadotAddress) {
            try {
              await invoke("attach_logs_to_ticket", {
                accountId: polkadotAddress,
                ticketId: ticket.id.toString(),
              });
            } catch (error) {
              logsFailed = true;
              console.warn("Failed to attach logs to support ticket", error);
            }
          }

          setIsSubmitting(false);
          setIsModalOpen(false);
          createTicketModalRef.current?.resetForm();
          if (attachmentError) {
            toast.error(attachmentError);
          } else {
            toast.success("Ticket created successfully!");
          }
          // Reported after the ticket's own outcome so the primary result reads
          // first: the ticket did succeed, only the logs did not.
          if (logsFailed) {
            toast.warning("Application logs could not be attached", {
              description:
                "Your ticket was created. You can attach the logs to a reply, or support will ask for them.",
            });
          }
          refetch();
        },
        onError: (error) => {
          setIsSubmitting(false);
          toast.error(error.message || "Failed to create ticket");
        },
      }
    );
  };

  const handleRefresh = () => {
    refetch();
  };

  const handleViewMessages = (ticket: SupportTicket) => {
    setSelectedTicket(ticket);
    setIsMessagesDialogOpen(true);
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

  const handleCloseMessagesDialog = () => {
    setIsMessagesDialogOpen(false);
    setSelectedTicket(null);
  };

  // With no ticket yet, the list's own empty state offers the first one.
  const isSearching = debouncedSearchTerm.trim() !== "";
  const offersNewTicket = sortedTickets.length > 0 || isSearching || Boolean(error);

  // Check if user is logged in with mnemonic (access key)
  const isAccessKeyLogin = oauthSession?.provider === "mnemonic";
  const showGate = isAccessKeyLogin;

  return (
    <>
      {showGate ? (
        <AccessKeyLoginGate />
      ) : (
        <div className="flex w-full flex-col gap-6 px-3 pb-10 pt-2">
          <h1 className="sr-only">Help</h1>

          <HelpLinks />

          <section
            aria-labelledby="tickets-heading"
            className="flex flex-col gap-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2
                id="tickets-heading"
                className="text-body-02 text-drive-text"
              >
                Your tickets
              </h2>
              <div className="flex items-center gap-2">
                <div className="w-[207px]">
                  <SearchInput
                    value={searchTerm}
                    onChange={(value: string) => setSearchTerm(value)}
                    placeholder="Search tickets"
                  />
                </div>
                <RefreshButton
                  refetching={isRefetching}
                  onClick={handleRefresh}
                  ariaLabel="Refresh tickets"
                />
                {offersNewTicket && (
                  <Button variant="primary" size="compact" onClick={handleCreateTicket}>
                    + New ticket
                  </Button>
                )}
              </div>
            </div>

            <TicketsTable
              data={sortedTickets}
              isLoading={isLoading}
              isError={!!error}
              isRefreshing={isRefetching}
              onViewMessages={handleViewMessages}
              onCloseTicket={handleCloseTicket}
              onCreateTicket={handleCreateTicket}
              onRetry={() => void refetch()}
              isSearching={isSearching}
            />
          </section>
        </div>
      )}

      {/* Create Ticket Modal */}
      <CreateTicketModal
        ref={createTicketModalRef}
        open={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onSubmit={handleSubmitTicket}
        isLoading={isSubmitting}
      />

      {/* Close Ticket Confirmation Modal */}
      <ConfirmModal
        open={isCloseModalOpen}
        title="Close Ticket"
        description={
          <>
            Are you sure you want to close ticket{" "}
            <strong className="text-drive-text">{ticketToClose?.subject}</strong>
            ? This action is permanent
          </>
        }
        loading={isUpdating}
        onConfirm={handleConfirmCloseTicket}
        onCancel={handleCancelCloseTicket}
        confirmText={isUpdating ? "Closing..." : "Close Ticket"}
        cancelText="Cancel"
      />

      {/* Ticket Messages Dialog */}
      <TicketMessagesDialog
        open={isMessagesDialogOpen}
        onClose={handleCloseMessagesDialog}
        ticket={selectedTicket}
        onCloseTicket={handleCloseTicket}
      />

    </>
  );
};

export default Support;

// Tickets belong to a provider sign-in, so an account signed in with an
// access key gets the sign-in card here instead, without the access key
// button it has already used.
const AccessKeyLoginGate: React.FC = () => {
  const [version, setVersion] = useState<string>("");

  useEffect(() => {
    getVersion()
      .then((v) => setVersion(v))
      .catch(() => setVersion(""));
  }, []);

  return (
    <div className="flex w-full flex-1 items-center justify-center px-4 py-10">
      <AuthCard
        title="Sign in to see your tickets"
        description="Support tickets aren't available with an access key. Continue with one of these instead."
      >
        <OAuthButtonsGroup onAccessKeyClick={() => {}} hideAccessKey />
        <AuthLegal version={version || undefined} />
      </AuthCard>
    </div>
  );
};
