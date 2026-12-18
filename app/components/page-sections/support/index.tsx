"use client";

import React, { useState, useMemo, useRef, useEffect } from "react";
import { toast } from "sonner";
import {
  isRequestBlocked,
  plainErrorMessage,
} from "@/app/lib/utils/errorUtils";
import { openUrl } from "@tauri-apps/plugin-opener";
import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { InView } from "react-intersection-observer";
import { getDiagonalTextureSvgBackgroundImage } from "@/app/lib/ui-textures";

import TicketsTable from "./TicketsTable";
import CreateTicketModal, {
  CreateTicketData,
  CreateTicketModalRef,
} from "./CreateTicketModal";
import { useWalletAuth } from "@/lib/wallet-auth-context";
import TicketMessagesDialog from "./TicketMessagesDialog";
import { RefreshButton, RevealTextLine, SearchInput } from "../../ui";
import { BackgroundContainer } from "@/components/ui/BackgroundContainer";
import { LogoMark } from "@/components/ui/LogoMark";
import useCreateSupportTicket from "@/app/lib/hooks/useCreateSupportTicket";
import useUploadTicketAttachment from "@/app/lib/hooks/useUploadTicketAttachment";
import useSupportTickets, {
  SupportTicket,
} from "@/app/lib/hooks/useSupportTickets";
import useUpdateSupportTicket from "@/app/lib/hooks/useUpdateSupportTicket";
import CreateButton from "../../ui/button/CreateButton";
import ConfirmModal from "./SupportConfirmModal";
import { logsNotAttachedDescription } from "./logsNotAttached";
import { OAuthButtonsGroup } from "../../auth/OAuthButtons";
import InfoTooltip from "@/components/ui/info-tooltip";

// Single-page tickets fetch — the help-and-support page now lists all
// tickets in one shot rather than paginating. 1000 is a safe ceiling
// for any realistic user; the backend caps far below this in practice.
const ALL_TICKETS_LIMIT = 1000;
const SUPPORT_DOCS_URL = "https://docs.hippius.com/use/help-support";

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
  // A security check in front of the API refused the last create. The form
  // says so in place and keeps what was typed.
  const [createBlocked, setCreateBlocked] = useState(false);
  // The ticket was created but its file was not attached: the form stays
  // open on it, saying why, with Try again and Remove.
  const [attachmentFailure, setAttachmentFailure] = useState<{
    ticketId: string;
    messageId: string | null;
    path: string;
    name: string;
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
                  filePath: attachment.path,
                  filename: attachment.name,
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
              path: attachment.path,
              name: attachment.name,
              error: attachmentError,
            });
          } else {
            setIsModalOpen(false);
            createTicketModalRef.current?.resetForm();
            toast.success("Ticket created successfully!");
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
    toast.success("Ticket created successfully!");
  };

  const handleRetryTicketAttachment = async () => {
    if (!attachmentFailure?.messageId) return;
    setIsSubmitting(true);
    try {
      await uploadAttachment({
        ticket_id: attachmentFailure.ticketId,
        message_id: attachmentFailure.messageId,
        filePath: attachmentFailure.path,
        filename: attachmentFailure.name,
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

  // Check if user is logged in with mnemonic (access key)
  const isAccessKeyLogin = oauthSession?.provider === "mnemonic";
  const showGate = isAccessKeyLogin;

  return (
    <>
      {showGate ? (
        <AccessKeyLoginGate />
      ) : (
        <InView triggerOnce>
          {({ inView, ref }) => (
            <div
              ref={ref}
              className="flex flex-col px-4 pb-6 w-full"
            >
              {/* Page header — title + info tooltip on the left, New Ticket on the right.
                  Staggered RevealTextLine mirrors the entrance animation used on the
                  Settings page so navigating between sections feels consistent. */}
              <RevealTextLine
                rotate
                reveal={inView}
                className="delay-150 w-full"
                parentClassName="w-full mt-3"
              >
                <div className="flex items-center justify-between gap-3 px-1 w-full">
                  <div className="flex items-center gap-2">
                    <p className="text-[24px] font-medium leading-8 text-black-700 dark:text-white">
                      My Tickets
                    </p>
                    <InfoTooltip
                      ariaLabel="About support tickets"
                      align="start"
                      contentClassName="max-w-[280px]"
                      learnMoreUrl={SUPPORT_DOCS_URL}
                    >
                      View and manage your support tickets. Click &ldquo;New
                      Ticket&rdquo; to start a conversation with our support team.
                    </InfoTooltip>
                  </div>

                  <CreateButton
                    text="+ New Ticket"
                    isLoading={false}
                    onClick={handleCreateTicket}
                  />
                </div>
              </RevealTextLine>

              {/* Tickets card — outer ring with search/refresh header, inner table.
                  Reveals slightly after the header so the eye lands on the title first. */}
              <RevealTextLine
                rotate
                reveal={inView}
                className="delay-300 w-full"
                parentClassName="w-full mt-6 overflow-visible"
              >
                <div className="flex flex-col items-center w-full rounded-[8px] border overflow-hidden bg-grey-light-300 border-grey-dark-100 dark:bg-black-primary-bg dark:border-black-300 shadow-[0px_1px_1.1px_rgba(0,0,0,0.04)]">
                  <div className="flex h-[46px] w-full items-center justify-end gap-2 pl-[14px] pr-[10px]">
                    <div className="w-[207px]">
                      <SearchInput
                        value={searchTerm}
                        onChange={(value: string) => setSearchTerm(value)}
                        placeholder="Search Global"
                      />
                    </div>
                    <RefreshButton
                      refetching={isRefetching}
                      onClick={handleRefresh}
                      ariaLabel="Refresh tickets"
                    />
                  </div>

                  <div className="flex flex-col w-full flex-1 rounded-tl-[8px] rounded-tr-[8px] border-t border-grey-dark-100 bg-white dark:bg-black-600 dark:border-black-300 overflow-hidden">
                    <TicketsTable
                      data={sortedTickets}
                      isLoading={isLoading}
                      isError={!!error}
                      isRefreshing={isRefetching}
                      onViewMessages={handleViewMessages}
                      onCloseTicket={handleCloseTicket}
                      onCreateTicket={handleCreateTicket}
                    />
                  </div>
                </div>
              </RevealTextLine>

            </div>
          )}
        </InView>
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
        title="Close Ticket"
        description={
          <div className="max-w-[20.25rem] w-full text-center mx-auto">
            Are you sure you want to close ticket{" "}
            <strong>{ticketToClose?.subject}</strong>? This action is permanent
          </div>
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

// Pre-computed diagonal SVG textures used for the corner backdrops
// around the login card. Lifted from NoEntriesBackgroundContainer so
// the visual matches the rest of the framed-dialog surfaces (and the
// hippius-web VM beta-access state that inspired this design).
const cornerTextureLight = getDiagonalTextureSvgBackgroundImage({
  opacity: 0.21,
});
const cornerTextureDark = getDiagonalTextureSvgBackgroundImage({
  color: "white",
  opacity: 0.1,
});

// Access-key login gate.
//
// Renders the BackgroundContainer "framed dialog" frame (matching the Figma
// blue-bordered card) with the Sign In to Hippius card content inside —
// minus the Access Key button, since the user is *already* on access-key
// and needs to switch to an OAuth provider to access tickets.
const AccessKeyLoginGate: React.FC = () => {
  const [version, setVersion] = useState<string>("");

  useEffect(() => {
    getVersion()
      .then((v) => setVersion(v))
      .catch(() => setVersion(""));
  }, []);

  return (
    <div className="flex flex-1 w-full items-center justify-center px-4 py-6 overflow-hidden">
      <div className="relative">
        {/* Diagonal-texture backdrop tiles sitting OUTSIDE the dialog
            at the top-left and bottom-right corners. The tiles are
            sized to the viewport (w-screen h-screen) — not to the
            card — so on very wide displays the texture still reaches
            the viewport edges instead of leaving large blank
            quadrants beside a relatively small card. Positioning is
            anchored to the card via right-full bottom-full (top-left)
            and left-full top-full (bottom-right), and the parent flex
            container's overflow-hidden clips any overflow. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute right-full bottom-full w-screen h-screen bg-[rgba(242,242,242,0.42)] dark:hidden"
          style={{ backgroundImage: cornerTextureLight }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-full top-full w-screen h-screen bg-[rgba(242,242,242,0.42)] dark:hidden"
          style={{ backgroundImage: cornerTextureLight }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute right-full bottom-full w-screen h-screen bg-[#1A1A1A] hidden dark:block"
          style={{ backgroundImage: cornerTextureDark }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-full top-full w-screen h-screen bg-[#1A1A1A] hidden dark:block"
          style={{ backgroundImage: cornerTextureDark }}
        />

      <BackgroundContainer
        className="relative w-full max-w-[613px]"
        fillClassName="fill-[#f9f9f9] dark:fill-[#262626]"
        hippoIconClassName="fill-[#989898] dark:fill-[#5e5e5e]"
        contentClassName="flex justify-center"
        shellClassName="w-full min-w-0 max-w-[613px]"
        cardClassName="w-full min-w-0 max-w-full p-[min(1rem,16px)] gap-[min(0.75rem,12px)] items-center"
      >
        <LogoMark />

        <h1 className="w-full text-center text-grey-10 dark:text-grey-light-100 font-medium text-[min(1.75rem,28px)] leading-[min(2.25rem,36px)] tracking-[-0.03em]">
          Log In to Hippius Drive
        </h1>

        <p className="self-stretch text-center text-grey-50 dark:text-grey-dark-600 font-medium text-[16px] leading-[22px] tracking-[-0.32px]">
          Support tickets are not available with Access Key login. Please sign
          in with one of the following providers to access this feature.
        </p>

        <div className="flex flex-col gap-[min(1rem,16px)] items-center w-full">
          <OAuthButtonsGroup onAccessKeyClick={() => {}} hideAccessKey />

          <div className="h-px w-full bg-grey-80 dark:bg-[#494949]" />

          <p className="w-full text-center text-[min(0.75rem,12px)] leading-[min(1.125rem,18px)] tracking-[-0.02em] text-grey-dark-800 font-medium">
            By continuing you agree to our
            <br />
            <button
              type="button"
              onClick={() =>
                openUrl("https://hippius.com/terms-and-conditions")
              }
              className="font-semibold text-primary-50 dark:text-primary-65 hover:text-primary-60 transition-colors cursor-pointer"
            >
              Terms and Conditions
            </button>{" "}
            and{" "}
            <button
              type="button"
              onClick={() => openUrl("https://hippius.com/privacy-policy")}
              className="font-semibold text-primary-50 dark:text-primary-65 hover:text-primary-60 transition-colors cursor-pointer"
            >
              Privacy Policy
            </button>
          </p>

          {version && (
            <p className="text-[min(0.75rem,12px)] leading-[min(1.125rem,18px)] tracking-[-0.02em] text-grey-dark-600 font-medium">
              Version {version}
            </p>
          )}
        </div>
      </BackgroundContainer>
      </div>
    </div>
  );
};
